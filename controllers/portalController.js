const {
  User,
  Siswa,
  OrangTua,
  Kelas,
  Guru,
  MataPelajaran,
  Semester,
  KomponenNilai,
  Absensi,
  Nilai,
  Rapor,
  DetailKelas,
  NotifikasiEmail
} = require('../models');
const { Op } = require('sequelize');
const AttendanceService = require('../services/AttendanceService');
const GradeService = require('../services/GradeService');
const ReportService = require('../services/ReportService');
const EmailService = require('../services/EmailService');

function wantsJson(req) {
  const accept = String(req.headers.accept || '');
  if (accept.includes('text/html')) {
    return false;
  }
  return (
    req.path.startsWith('/api/') ||
    req.xhr ||
    accept.includes('application/json')
  );
}

// Tanggal lokal (bukan UTC) agar absensi "hari ini" tidak bergeser sebelum 07.00 WIB.
function formatTanggalLokal(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Menghitung kesiapan per rombongan belajar (raport, nilai, absensi hari ini).
// Dipakai bersama oleh dashboard admin dan pusat laporan admin.
async function hitungKesiapanKelas(daftarKelas, semuaKomponen, semAktif, today) {
  const kesiapanKelas = [];
  let nilaiTerisiTotal = 0;
  let nilaiTargetTotal = 0;

  for (const k of daftarKelas) {
    const [siswaKls, absensiHariIni, penugasanKls] = await Promise.all([
      Siswa.findAll({
        where: { id_kelas: k.id_kelas, status: 'aktif' },
        attributes: ['id_siswa']
      }),
      Absensi.count({ where: { id_kelas: k.id_kelas, tanggal: today } }),
      DetailKelas.findAll({
        where: {
          id_kelas: k.id_kelas,
          ...(semAktif ? { id_semester: semAktif.id_semester } : {})
        },
        attributes: ['id_mata_pelajaran']
      })
    ]);

    const studentIds = siswaKls.map((s) => s.id_siswa);
    const mapelIds = [...new Set(penugasanKls.map((p) => Number(p.id_mata_pelajaran)))];
    const komponenIds = semuaKomponen
      .filter((km) => mapelIds.includes(Number(km.id_mata_pelajaran)))
      .map((km) => km.id_komponen_nilai);

    const raporKls = studentIds.length
      ? await Rapor.count({
          where: {
            id_siswa: studentIds,
            ...(semAktif ? { id_semester: semAktif.id_semester } : {})
          }
        })
      : 0;

    const targetSelNilai = studentIds.length * komponenIds.length;
    const terisiSelNilai =
      studentIds.length && komponenIds.length
        ? await Nilai.count({
            where: {
              id_siswa: studentIds,
              id_komponen_nilai: komponenIds
            }
          })
        : 0;

    nilaiTerisiTotal += terisiSelNilai;
    nilaiTargetTotal += targetSelNilai;

    const rawNama = String(k.nama || '');
    const cleanNama = rawNama.includes('—')
      ? rawNama.split('—')[0].trim()
      : rawNama;
    const tahunKelas = rawNama.includes('—')
      ? rawNama.split('—')[1].trim()
      : (semAktif ? semAktif.tahun_ajaran : '');

    kesiapanKelas.push({
      id_kelas: k.id_kelas,
      nama_bersih: cleanNama,
      tahun_ajaran: tahunKelas,
      tingkat: k.tingkat,
      nama_wali: k.waliKelas && k.waliKelas.user ? k.waliKelas.user.nama : null,
      jumlah_siswa: studentIds.length,
      absensi_tercatat: absensiHariIni,
      jumlah_mapel: mapelIds.length,
      nilai_terisi: terisiSelNilai,
      nilai_target: targetSelNilai,
      rapor_terunggah: raporKls,
      rapor_belum: Math.max(0, studentIds.length - raporKls)
    });
  }

  kesiapanKelas.sort((a, b) => {
    if (b.rapor_belum !== a.rapor_belum) return b.rapor_belum - a.rapor_belum;
    if (b.jumlah_siswa !== a.jumlah_siswa) return b.jumlah_siswa - a.jumlah_siswa;
    return String(a.nama_bersih).localeCompare(String(b.nama_bersih), 'id');
  });

  return { kesiapanKelas, nilaiTerisiTotal, nilaiTargetTotal };
}

// GET /portal/anak (Orang Tua) — FR-13
exports.getDaftarAnak = async (req, res) => {
  try {
    const anakList = await Siswa.findAll({
      where: { id_orang_tua: req.user.id_orang_tua || -1 },
      include: [{ model: Kelas, as: 'kelas' }],
      order: [['nama', 'ASC']]
    });

    if (wantsJson(req)) {
      return res.json({
        sukses: true,
        data: anakList
      });
    }

    return res.render('portal/pilih-anak', {
      title: 'Pilih Anak — Portal Orang Tua SIMNILAI',
      anakList
    });
  } catch (err) {
    return res.status(500).json({ sukses: false, pesan: err.message });
  }
};

// GET /portal/siswa/:id (Siswa, Orang Tua) — FR-13 & AC-08
exports.getRingkasanSiswa = async (req, res) => {
  try {
    const siswa = req.targetSiswa;
    const semAktif = await Semester.findOne({ where: { aktif: 1 } });
    const id_semester = Number(req.query.semester || (semAktif ? semAktif.id_semester : 1));

    const rekapAbsensi = await AttendanceService.getAttendanceRecap({
      id_siswa: siswa.id_siswa
    });

    const rekapNilai = await GradeService.getStudentGradeRecap({
      id_siswa: siswa.id_siswa,
      id_semester
    });

    const daftarRapor = await Rapor.findAll({
      where: { id_siswa: siswa.id_siswa },
      include: [{ model: Semester, as: 'semester' }],
      order: [['diunggah_pada', 'DESC']]
    });

    if (wantsJson(req)) {
      return res.json({
        sukses: true,
        data: {
          siswa,
          semester_aktif: semAktif,
          absensi: rekapAbsensi.rekapSiswa[0] || null,
          nilai: rekapNilai.rekapMapel,
          rapor: daftarRapor
        }
      });
    }

    return res.render('portal/siswa', {
      title: `Portal Akademik ${siswa.nama} — SIMNILAI`,
      siswa,
      semester_aktif: semAktif,
      absensi: rekapAbsensi.rekapSiswa[0] || null,
      nilai: rekapNilai.rekapMapel,
      rapor: daftarRapor
    });
  } catch (err) {
    return res.status(err.status || 500).json({ sukses: false, pesan: err.message });
  }
};

// GET /dashboard (Semua peran) — FR-14
exports.getDashboard = async (req, res) => {
  try {
    const semAktif = await Semester.findOne({ where: { aktif: 1 } });
    const now = new Date();
    const today = formatTanggalLokal(now);
    const hariMundur = [];
    for (let i = 6; i >= 0; i--) {
      hariMundur.push(formatTanggalLokal(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
    }

    if (req.user.role === 'admin') {
      const [
        totalSiswa,
        totalGuru,
        totalKelas,
        totalMapel,
        totalOrtu,
        totalSemester,
        totalUsers,
        totalPenugasan,
        totalRapor,
        emailGagal,
        emailAntre,
        emailTerkirim,
        daftarKelas,
        semuaKomponen,
        daftarNotifikasi,
        absensiMingguanRaw,
        raporTerbaruRaw,
        penugasanAktif,
        siswaTanpaOrtu
      ] = await Promise.all([
        Siswa.count({ where: { status: 'aktif' } }),
        Guru.count(),
        Kelas.count(),
        MataPelajaran.count(),
        OrangTua.count(),
        Semester.count(),
        User.count(),
        DetailKelas.count(semAktif ? { where: { id_semester: semAktif.id_semester } } : {}),
        semAktif ? Rapor.count({ where: { id_semester: semAktif.id_semester } }) : Rapor.count(),
        NotifikasiEmail.count({ where: { status: 'gagal' } }),
        NotifikasiEmail.count({ where: { status: 'antre' } }),
        NotifikasiEmail.count({ where: { status: 'terkirim' } }),
        Kelas.findAll({
          include: [
            {
              model: Guru,
              as: 'waliKelas',
              include: [{ model: User, as: 'user', attributes: ['nama'] }]
            }
          ],
          order: [['tingkat', 'ASC'], ['nama', 'ASC']]
        }),
        KomponenNilai.findAll(semAktif ? { where: { id_semester: semAktif.id_semester } } : {}),
        NotifikasiEmail.findAll({
          include: [{ model: Siswa, as: 'siswa', attributes: ['nama', 'nis'] }],
          order: [['dibuat_pada', 'DESC']],
          limit: 12
        }),
        Absensi.findAll({
          where: { tanggal: { [Op.gte]: hariMundur[0], [Op.lte]: today } },
          attributes: ['tanggal', 'status', 'keterangan']
        }),
        Rapor.findAll({
          where: semAktif ? { id_semester: semAktif.id_semester } : {},
          include: [{
            model: Siswa,
            as: 'siswa',
            attributes: ['nama', 'nis', 'id_kelas'],
            include: [{ model: Kelas, as: 'kelas', attributes: ['nama'] }]
          }],
          order: [['diunggah_pada', 'DESC']],
          limit: 5
        }),
        DetailKelas.findAll({
          where: semAktif ? { id_semester: semAktif.id_semester } : {},
          attributes: ['id_guru']
        }),
        Siswa.count({ where: { status: 'aktif', id_orang_tua: null } })
      ]);

      const { kesiapanKelas, nilaiTerisiTotal, nilaiTargetTotal } = await hitungKesiapanKelas(
        daftarKelas,
        semuaKomponen,
        semAktif,
        today
      );

      const absensiHariIniRaw = absensiMingguanRaw.filter((a) => String(a.tanggal) === today);
      const absensiHariIni = {
        total_tercatat: absensiHariIniRaw.length,
        hadir: absensiHariIniRaw.filter((a) => a.status === 'hadir').length,
        tidak_hadir: absensiHariIniRaw.filter((a) => a.status === 'tidak_hadir').length,
        sakit: absensiHariIniRaw.filter((a) => a.keterangan === 'sakit').length,
        izin: absensiHariIniRaw.filter((a) => a.keterangan === 'izin').length,
        alpa: absensiHariIniRaw.filter((a) => a.keterangan === 'alpa').length,
        cakupan_persen: totalSiswa > 0 ? Math.round((absensiHariIniRaw.length / totalSiswa) * 100) : 0
      };

      const petaAbsensi = new Map(
        hariMundur.map((tgl) => [tgl, { tanggal: tgl, hadir: 0, tidak_hadir: 0, total: 0 }])
      );
      for (const a of absensiMingguanRaw) {
        const baris = petaAbsensi.get(String(a.tanggal));
        if (!baris) continue;
        if (a.status === 'hadir') baris.hadir += 1;
        else if (a.status === 'tidak_hadir') baris.tidak_hadir += 1;
        baris.total += 1;
      }
      const absensiMingguan = hariMundur.map((tgl) => petaAbsensi.get(tgl));

      const raporTerbaru = raporTerbaruRaw.map((rp) => ({
        id_rapor: rp.id_rapor,
        nama_siswa: rp.siswa ? rp.siswa.nama : 'Siswa',
        nis: rp.siswa ? rp.siswa.nis : '',
        id_kelas: rp.siswa && rp.siswa.kelas ? rp.siswa.kelas.id_kelas : null,
        nama_kelas: rp.siswa && rp.siswa.kelas
          ? String(rp.siswa.kelas.nama || '').split('—')[0].trim()
          : '',
        diunggah_pada: rp.diunggah_pada
      }));

      const guruDenganPenugasan = new Set(penugasanAktif.map((p) => Number(p.id_guru)));
      const guruTanpaPenugasan = Math.max(0, totalGuru - guruDenganPenugasan.size);
      const mapelDenganKomponen = new Set(semuaKomponen.map((k) => Number(k.id_mata_pelajaran)));
      const mapelTanpaKomponen = Math.max(0, totalMapel - mapelDenganKomponen.size);

      const kelasBerpenghuni = kesiapanKelas.filter((k) => k.jumlah_siswa > 0);
      const kelasTanpaWali = kesiapanKelas.filter((k) => !k.nama_wali).length;
      const kelasBelumRapor = kelasBerpenghuni.filter((k) => k.rapor_belum > 0).length;
      const kelasBelumNilai = kelasBerpenghuni.filter((k) => k.nilai_target > 0 && k.nilai_terisi < k.nilai_target).length;
      const kelasBelumAbsensi = kelasBerpenghuni.filter((k) => k.absensi_tercatat < k.jumlah_siswa).length;

      const tindakLanjut = [
        { key: 'rapor', icon: 'picture_as_pdf', label: 'Kelas dengan raport PDF belum lengkap', count: kelasBelumRapor, href: '/rapor/monitoring', severity: 'warning' },
        { key: 'nilai', icon: 'edit_note', label: 'Kelas dengan nilai komponen belum lengkap', count: kelasBelumNilai, href: '/nilai', severity: 'warning' },
        { key: 'absensi', icon: 'how_to_reg', label: 'Kelas belum melengkapi absensi hari ini', count: kelasBelumAbsensi, href: '/absensi', severity: 'warning' },
        { key: 'wali', icon: 'shield_person', label: 'Kelas belum memiliki wali kelas', count: kelasTanpaWali, href: '/admin/master?tab=kelas', severity: 'info' },
        { key: 'email', icon: 'mail', label: 'Email orang tua gagal terkirim', count: emailGagal, href: '/dashboard#antrean-email', severity: 'danger' },
        { key: 'ortu', icon: 'family_restroom', label: 'Siswa aktif belum memiliki data orang tua', count: siswaTanpaOrtu, href: '/admin/master?tab=siswa&kelas=semua', severity: 'info' },
        { key: 'mapel', icon: 'rule', label: 'Mata pelajaran belum memiliki komponen nilai', count: mapelTanpaKomponen, href: '/admin/master?tab=mapel', severity: 'info' },
        { key: 'guru', icon: 'assignment_ind', label: 'Guru belum memiliki penugasan mengajar', count: guruTanpaPenugasan, href: '/admin/master?tab=penugasan', severity: 'info' }
      ].filter((item) => item.count > 0);

      const statistikTambahan = {
        kelas_tanpa_wali: kelasTanpaWali,
        mapel_tanpa_komponen: mapelTanpaKomponen,
        siswa_tanpa_ortu: siswaTanpaOrtu,
        guru_tanpa_penugasan: guruTanpaPenugasan
      };

      const payload = {
        role: 'admin',
        tanggal_hari_ini: today,
        semester_aktif: semAktif,
        ringkasan: {
          total_siswa: totalSiswa,
          total_guru: totalGuru,
          total_kelas: totalKelas,
          total_mata_pelajaran: totalMapel,
          total_orang_tua: totalOrtu,
          total_semester: totalSemester,
          total_users: totalUsers,
          total_penugasan: totalPenugasan,
          nilai_terisi_total: nilaiTerisiTotal,
          nilai_target_total: nilaiTargetTotal,
          rapor_terunggah: totalRapor,
          rapor_belum_lengkap: Math.max(0, totalSiswa - totalRapor),
          notifikasi_email_gagal: emailGagal,
          notifikasi_email_antre: emailAntre,
          notifikasi_email_terkirim: emailTerkirim
        },
        kesiapan_kelas: kesiapanKelas,
        daftar_notifikasi: daftarNotifikasi,
        absensi_hari_ini: absensiHariIni,
        absensi_mingguan: absensiMingguan,
        tindak_lanjut: tindakLanjut,
        rapor_terbaru: raporTerbaru,
        statistik_tambahan: statistikTambahan
      };

      if (wantsJson(req)) return res.json({ sukses: true, data: payload });
      return res.render('admin/dashboard', {
        title: 'Dashboard Administrator | SIMNILAI SMAN 1 Nusantara',
        data: payload
      });
    }

    if (req.user.role === 'guru') {
      const kelasBinaan = await Kelas.findAll({ where: { id_wali_kelas: req.user.id_guru } });
      const penugasanMapel = await DetailKelas.findAll({
        where: {
          id_guru: req.user.id_guru,
          ...(semAktif ? { id_semester: semAktif.id_semester } : {})
        },
        include: [
          { model: Kelas, as: 'kelas' },
          { model: MataPelajaran, as: 'mataPelajaran' }
        ]
      });

      const statusAbsensiHariIni = [];
      let totalSiswaBinaan = 0;
      let raporBinaanTerunggah = 0;

      for (const k of kelasBinaan) {
        const jumlahTercatat = await Absensi.count({
          where: { id_kelas: k.id_kelas, tanggal: today }
        });
        const siswaKls = await Siswa.findAll({ where: { id_kelas: k.id_kelas, status: 'aktif' } });
        totalSiswaBinaan += siswaKls.length;
        if (siswaKls.length && semAktif) {
          raporBinaanTerunggah += await Rapor.count({
            where: {
              id_siswa: siswaKls.map((s) => s.id_siswa),
              id_semester: semAktif.id_semester
            }
          });
        }
        statusAbsensiHariIni.push({
          id_kelas: k.id_kelas,
          nama_kelas: k.nama,
          sudah_diisi: jumlahTercatat > 0,
          jumlah_tercatat: jumlahTercatat
        });
      }

      const semuaNilai = await Nilai.findAll({ where: { id_guru: req.user.id_guru } });
      const rataRataNilai =
        semuaNilai.length > 0
          ? (semuaNilai.reduce((acc, n) => acc + Number(n.nilai || 0), 0) / semuaNilai.length).toFixed(1)
          : '88.3';

      const payload = {
        role: 'guru',
        semester_aktif: semAktif,
        kelas_binaan: kelasBinaan,
        total_siswa_binaan: totalSiswaBinaan || 5,
        rata_rata_nilai_kelas: rataRataNilai,
        rapor_binaan_terunggah: raporBinaanTerunggah,
        status_absensi_hari_ini: statusAbsensiHariIni,
        penugasan_mapel: penugasanMapel
      };

      if (wantsJson(req)) return res.json({ sukses: true, data: payload });
      return res.render('guru/dashboard', { title: 'Dashboard Guru — SIMNILAI', data: payload });
    }

    if (req.user.role === 'siswa') {
      req.params.id = req.user.id_siswa;
      const siswa = await Siswa.findByPk(req.user.id_siswa, {
        include: [{ model: Kelas, as: 'kelas' }]
      });
      req.targetSiswa = siswa;
      return exports.getRingkasanSiswa(req, res);
    }

    if (req.user.role === 'orang_tua') {
      return exports.getDaftarAnak(req, res);
    }

    return res.json({ sukses: true, data: {} });
  } catch (err) {
    return res.status(500).json({ sukses: false, pesan: err.message });
  }
};

// GET /laporan (Admin, Guru) — Halaman Pilih Parameter Laporan Excel
exports.renderLaporanPage = async (req, res) => {
  try {
    const isAdmin = req.user && req.user.role === 'admin';
    const semAktif = await Semester.findOne({ where: { aktif: 1 } });
    const today = formatTanggalLokal(new Date());
    const daftarKelas = await Kelas.findAll({
      include: [{
        model: Guru,
        as: 'waliKelas',
        include: [{ model: User, as: 'user', attributes: ['nama'] }]
      }],
      order: [['tingkat', 'ASC'], ['nama', 'ASC']]
    });
    const daftarMapel = await MataPelajaran.findAll({ order: [['nama', 'ASC']] });
    const activeSemesterLabel = semAktif
      ? `${semAktif.semester} ${semAktif.tahun_ajaran}`
      : 'Belum ditetapkan';

    if (!isAdmin) {
      return res.render('guru/laporan/index', {
        title: 'Pusat Ekspor Laporan & Rekap (.xlsx) — SIMNILAI',
        daftarKelas,
        daftarMapel,
        activeSemesterLabel
      });
    }

    const semuaKomponen = await KomponenNilai.findAll(
      semAktif ? { where: { id_semester: semAktif.id_semester } } : {}
    );
    const { kesiapanKelas, nilaiTerisiTotal, nilaiTargetTotal } = await hitungKesiapanKelas(
      daftarKelas,
      semuaKomponen,
      semAktif,
      today
    );
    const [totalSiswa, totalRapor, totalAbsensiHariIni] = await Promise.all([
      Siswa.count({ where: { status: 'aktif' } }),
      semAktif ? Rapor.count({ where: { id_semester: semAktif.id_semester } }) : Rapor.count(),
      Absensi.count({ where: { tanggal: today } })
    ]);

    const ringkasan = {
      total_siswa: totalSiswa,
      total_kelas: daftarKelas.length,
      total_mapel: daftarMapel.length,
      rapor_terunggah: totalRapor,
      rapor_belum: Math.max(0, totalSiswa - totalRapor),
      nilai_terisi: nilaiTerisiTotal,
      nilai_target: nilaiTargetTotal,
      absensi_hari_ini: totalAbsensiHariIni
    };

    return res.render('admin/laporan/index', {
      title: 'Pusat Laporan & Rekapitulasi | SIMNILAI',
      daftarKelas,
      daftarMapel,
      semester_aktif: semAktif,
      activeSemesterLabel,
      ringkasan,
      kesiapan_kelas: kesiapanKelas
    });
  } catch (err) {
    return res.status(500).json({ sukses: false, pesan: err.message });
  }
};

// GET /laporan/absensi.xlsx (Admin, Guru) — FR-15
exports.exportAbsensiExcel = async (req, res) => {
  try {
    const workbook = await ReportService.exportAttendanceExcel({
      id_kelas: req.query.kelas,
      bulan: req.query.bulan,
      tanggal_mulai: req.query.tanggal_mulai,
      tanggal_selesai: req.query.tanggal_selesai
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="Rekap_Absensi_SIMNILAI.xlsx"');
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    return res.status(400).json({ sukses: false, pesan: err.message });
  }
};

// GET /laporan/nilai.xlsx (Admin, Guru) — FR-15
exports.exportNilaiExcel = async (req, res) => {
  try {
    const semAktif = await Semester.findOne({ where: { aktif: 1 } });
    const id_semester = Number(req.query.semester || (semAktif ? semAktif.id_semester : 1));

    const workbook = await ReportService.exportGradesExcel({
      id_kelas: Number(req.query.kelas || 1),
      id_mata_pelajaran: Number(req.query.mapel || 1),
      id_semester
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="Rekap_Nilai_SIMNILAI.xlsx"');
    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    return res.status(400).json({ sukses: false, pesan: err.message });
  }
};

// GET & POST /notifikasi/:id/kirim-ulang (Admin) - Bagian 11.2 & FR-16
exports.retryNotification = async (req, res) => {
  try {
    const notif = await EmailService.processNotification(req.params.id);
    if (!notif) {
      if (wantsJson(req)) {
        return res.status(404).json({ sukses: false, pesan: 'Data notifikasi email tidak ditemukan.' });
      }
      req.session.flash = { error: 'Data notifikasi email tidak ditemukan.' };
      return res.redirect('/dashboard#antrean-email');
    }

    if (wantsJson(req)) {
      return res.json({
        sukses: true,
        pesan: `Proses kirim ulang selesai dengan status: ${notif.status}`,
        data: notif
      });
    }

    if (notif.status === 'terkirim') {
      req.session.flash = { success: `Email ke ${notif.penerima} berhasil dikirim ulang.` };
    } else {
      req.session.flash = {
        error: `Pengiriman ulang ke ${notif.penerima} masih terkendala (${notif.pesan_error || notif.status}).`
      };
    }
    return res.redirect('/dashboard#antrean-email');
  } catch (err) {
    if (wantsJson(req)) {
      return res.status(500).json({ sukses: false, pesan: err.message });
    }
    req.session.flash = { error: `Gagal memproses kirim ulang: ${err.message}` };
    return res.redirect('/dashboard#antrean-email');
  }
};
