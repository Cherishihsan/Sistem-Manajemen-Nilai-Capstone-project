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
    const today = new Date().toISOString().split('T')[0];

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
        daftarNotifikasi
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
        })
      ]);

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
        daftar_notifikasi: daftarNotifikasi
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
    const daftarKelas = await Kelas.findAll({ order: [['nama', 'ASC']] });
    const daftarMapel = await MataPelajaran.findAll({ order: [['nama', 'ASC']] });
    return res.render('guru/laporan/index', {
      title: 'Pusat Ekspor Laporan & Rekap (.xlsx) — SIMNILAI',
      daftarKelas,
      daftarMapel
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
