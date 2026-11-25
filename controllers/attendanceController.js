const AttendanceService = require('../services/AttendanceService');
const { Kelas, Siswa, Absensi } = require('../models');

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

// GET /absensi?kelas=&tanggal= (Wali Kelas, Admin) — FR-05
exports.getAbsensi = async (req, res) => {
  try {
    const tanggal = req.query.tanggal || new Date().toISOString().split('T')[0];
    const idKelas = Number(req.query.kelas || 0);

    let daftarKelasRaw = [];
    if (req.user.role === 'admin') {
      daftarKelasRaw = await Kelas.findAll({ order: [['nama', 'ASC']] });
    } else if (req.user.role === 'guru') {
      daftarKelasRaw = await Kelas.findAll({
        where: { id_wali_kelas: req.user.id_guru },
        order: [['nama', 'ASC']]
      });
    }

    const daftarKelas = await Promise.all(
      daftarKelasRaw.map(async (k) => {
        const jmlSiswa = await Siswa.count({ where: { id_kelas: k.id_kelas, status: 'aktif' } });
        const jmlAbsensi = await Absensi.count({ where: { id_kelas: k.id_kelas, tanggal } });
        const plain = k.toJSON ? k.toJSON() : k;
        plain.jumlah_siswa = jmlSiswa;
        plain.sudah_diisi_hari_ini = jmlAbsensi > 0;
        return plain;
      })
    );

    // HALAMAN 1: Jika belum memilih kelas, tampilkan halaman Pilihan Kelas yang bersih
    if (!idKelas) {
      if (wantsJson(req)) {
        const defaultKlsId = daftarKelas.length > 0 ? daftarKelas[0].id_kelas : 0;
        const daftarSiswa = defaultKlsId
          ? await AttendanceService.getClassAttendanceByDate(defaultKlsId, tanggal)
          : [];
        return res.json({
          sukses: true,
          data: {
            id_kelas: defaultKlsId,
            tanggal,
            daftarSiswa
          }
        });
      }
      return res.render('guru/absensi/pilih-kelas', {
        title: 'Pilih Kelas Absensi Harian — SIMNILAI',
        daftarKelas,
        tanggal
      });
    }

    // HALAMAN 2A: Setelah kelas dipilih, validasi hak akses & tampilkan tabel input absensi
    if (req.user.role === 'guru') {
      const allowed = daftarKelas.some((k) => Number(k.id_kelas) === Number(idKelas));
      if (!allowed) {
        return res.status(403).json({
          sukses: false,
          pesan: 'Akses Ditolak: Anda bukan Wali Kelas dari kelas tersebut.'
        });
      }
    }

    const kelasObj = daftarKelas.find((k) => Number(k.id_kelas) === Number(idKelas));
    const daftarSiswa = await AttendanceService.getClassAttendanceByDate(idKelas, tanggal);

    if (wantsJson(req)) {
      return res.json({
        sukses: true,
        data: {
          id_kelas: idKelas,
          tanggal,
          daftarSiswa
        }
      });
    }

    return res.render('guru/absensi/index', {
      title: `Absensi Harian ${kelasObj ? kelasObj.nama : ''} — SIMNILAI`,
      daftarKelas,
      selectedKelas: idKelas,
      namaKelas: kelasObj ? kelasObj.nama : `Kelas #${idKelas}`,
      tanggal,
      daftarSiswa
    });
  } catch (err) {
    return res.status(err.status || 500).json({ sukses: false, pesan: err.message });
  }
};

// POST /absensi (Wali Kelas) — FR-05, AC-01, AC-02, AC-03
exports.postAbsensi = async (req, res) => {
  try {
    const id_kelas = Number(req.body.id_kelas);
    const tanggal = req.body.tanggal || new Date().toISOString().split('T')[0];
    const id_wali_kelas = req.user.id_guru;

    let entries = req.body.entries;
    if (!Array.isArray(entries) && req.body.status && typeof req.body.status === 'object') {
      entries = Object.keys(req.body.status).map((idSiswa) => ({
        id_siswa: Number(idSiswa),
        status: req.body.status[idSiswa],
        keterangan: req.body.keterangan ? req.body.keterangan[idSiswa] : null
      }));
    }

    const result = await AttendanceService.saveDailyAttendance({
      id_kelas,
      id_wali_kelas,
      tanggal,
      entries
    });

    if (wantsJson(req)) {
      return res.status(200).json({
        sukses: true,
        pesan: 'Absensi harian berhasil disimpan.',
        data: result.savedRecords
      });
    }

    req.session.flash = { success: 'Absensi harian berhasil disimpan.' };
    return res.redirect(`/absensi?kelas=${id_kelas}&tanggal=${tanggal}`);
  } catch (err) {
    if (wantsJson(req)) {
      return res.status(err.status || 400).json({
        sukses: false,
        pesan: err.message
      });
    }
    req.session.flash = { error: err.message };
    return res.redirect('back');
  }
};

// GET /absensi/rekap?kelas=&bulan= (Sesuai peran) — FR-06 (Halaman 2B Terpisah)
exports.getRekapAbsensi = async (req, res) => {
  try {
    let id_kelas = req.query.kelas ? Number(req.query.kelas) : null;
    let id_siswa = req.query.siswa ? Number(req.query.siswa) : null;
    const bulan = req.query.bulan || null;

    if (req.user.role === 'siswa') {
      id_siswa = req.user.id_siswa;
    } else if (req.user.role === 'orang_tua') {
      if (id_siswa) {
        const anak = await Siswa.findByPk(id_siswa);
        if (!anak || Number(anak.id_orang_tua) !== Number(req.user.id_orang_tua)) {
          return res.status(403).json({
            sukses: false,
            pesan: 'Akses Ditolak: Siswa tidak terhubung dengan akun orang tua Anda.'
          });
        }
      } else {
        const anakList = await Siswa.findAll({ where: { id_orang_tua: req.user.id_orang_tua } });
        id_siswa = anakList.length ? anakList[0].id_siswa : -1;
      }
    } else if (req.user.role === 'guru') {
      const kelasWali = await Kelas.findAll({ where: { id_wali_kelas: req.user.id_guru } });
      if (id_kelas) {
        const isWali = kelasWali.some((k) => Number(k.id_kelas) === Number(id_kelas));
        if (!isWali) {
          return res.status(403).json({
            sukses: false,
            pesan: 'Akses Ditolak: Anda hanya dapat melihat rekap absensi kelas binaan Anda.'
          });
        }
      } else if (!wantsJson(req)) {
        return res.redirect('/absensi');
      } else if (kelasWali.length > 0) {
        id_kelas = kelasWali[0].id_kelas;
      }
    } else if (req.user.role === 'admin' && !id_kelas && !wantsJson(req)) {
      return res.redirect('/absensi');
    }

    const recap = await AttendanceService.getAttendanceRecap({
      id_kelas,
      id_siswa,
      bulan,
      tanggal_mulai: req.query.tanggal_mulai,
      tanggal_selesai: req.query.tanggal_selesai
    });

    if (wantsJson(req)) {
      return res.json({
        sukses: true,
        data: recap
      });
    }

    const kelasObj = id_kelas ? await Kelas.findByPk(id_kelas) : null;
    return res.render('guru/absensi/rekap', {
      title: `Rekap Kehadiran ${kelasObj ? kelasObj.nama : ''} — SIMNILAI`,
      selectedKelas: id_kelas,
      namaKelas: kelasObj ? kelasObj.nama : `Kelas #${id_kelas}`,
      rekap: recap
    });
  } catch (err) {
    return res.status(err.status || 500).json({ sukses: false, pesan: err.message });
  }
};
