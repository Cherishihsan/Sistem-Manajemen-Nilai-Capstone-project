const GradeService = require('../services/GradeService');
const { Kelas, Semester, DetailKelas, Siswa, MataPelajaran } = require('../models');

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

// GET /nilai?kelas=&mapel=&semester= (Guru Mapel, Wali Kelas, Admin) — FR-07 & AC-05
exports.getNilaiGrid = async (req, res) => {
  try {
    const semAktif = await Semester.findOne({ where: { aktif: 1 } });
    const id_semester = Number(req.query.semester || (semAktif ? semAktif.id_semester : 1));
    const id_kelas = Number(req.query.kelas || 0);
    const id_mata_pelajaran = Number(req.query.mapel || 0);

    const daftarPenugasanRaw =
      req.user.role === 'guru'
        ? await DetailKelas.findAll({
            where: { id_guru: req.user.id_guru, id_semester },
            include: [
              { model: Kelas, as: 'kelas' },
              { model: MataPelajaran, as: 'mataPelajaran' }
            ],
            order: [['id_kelas', 'ASC'], ['id_mata_pelajaran', 'ASC']]
          })
        : await DetailKelas.findAll({
            where: { id_semester },
            include: [
              { model: Kelas, as: 'kelas' },
              { model: MataPelajaran, as: 'mataPelajaran' }
            ],
            order: [['id_kelas', 'ASC'], ['id_mata_pelajaran', 'ASC']]
          });

    // Hitung jumlah siswa aktif per kelas untuk ditampilkan di kartu pilihan kelas
    const daftarPenugasan = await Promise.all(
      daftarPenugasanRaw.map(async (p) => {
        const jmlSiswa = await Siswa.count({
          where: { id_kelas: p.id_kelas, status: 'aktif' }
        });
        const plain = p.toJSON ? p.toJSON() : p;
        plain.jumlah_siswa = jmlSiswa;
        return plain;
      })
    );

    // HALAMAN 1: Jika belum memilih kelas & mapel, tampilkan halaman Pilihan Kelas yang bersih
    if (!id_kelas || !id_mata_pelajaran) {
      if (wantsJson(req)) {
        return res.json({
          sukses: true,
          data: {
            id_semester,
            daftarPenugasan,
            komponenList: [],
            rows: []
          }
        });
      }
      return res.render('guru/nilai/pilih-kelas', {
        title: 'Pilih Kelas & Mata Pelajaran — SIMNILAI',
        id_semester,
        semesterLabel: semAktif ? `${semAktif.semester} ${semAktif.tahun_ajaran}` : 'Ganjil 2026/2027',
        daftarPenugasan
      });
    }

    // HALAMAN 2: Setelah kelas & mapel dipilih, verifikasi akses (AC-05) lalu tampilkan Tabel Nilai Siswa
    const kelasObj = await Kelas.findByPk(id_kelas);
    const mapelObj = await MataPelajaran.findByPk(id_mata_pelajaran);

    if (req.user.role === 'guru') {
      const isWaliKelas = kelasObj && Number(kelasObj.id_wali_kelas) === Number(req.user.id_guru);
      if (!isWaliKelas) {
        await GradeService.verifyTeacherAssignment({
          id_guru: req.user.id_guru,
          id_kelas,
          id_mata_pelajaran,
          id_semester
        });
      }
    }

    const grid = await GradeService.getClassGradeGrid({
      id_kelas,
      id_mata_pelajaran,
      id_semester
    });

    if (wantsJson(req)) {
      return res.json({
        sukses: true,
        data: {
          id_kelas,
          id_mata_pelajaran,
          id_semester,
          ...grid
        }
      });
    }

    return res.render('guru/nilai/index', {
      title: `Input Nilai ${kelasObj ? kelasObj.nama : ''} — SIMNILAI`,
      id_kelas,
      id_mata_pelajaran,
      id_semester,
      namaKelas: kelasObj ? kelasObj.nama : `Kelas #${id_kelas}`,
      namaMapel: mapelObj ? mapelObj.nama : `Mapel #${id_mata_pelajaran}`,
      daftarPenugasan,
      ...grid
    });
  } catch (err) {
    return res.status(err.status || 400).json({
      sukses: false,
      pesan: err.message
    });
  }
};

// POST /nilai (Guru Mapel) — FR-07, AC-04, AC-05
exports.postNilai = async (req, res) => {
  try {
    const id_guru = req.user.id_guru;
    const id_kelas = Number(req.body.id_kelas);
    const id_mata_pelajaran = Number(req.body.id_mata_pelajaran);
    const id_semester = Number(req.body.id_semester);
    let entries = req.body.entries;

    if (!Array.isArray(entries) && req.body.scores && typeof req.body.scores === 'object') {
      entries = [];
      for (const [idSiswa, kompObj] of Object.entries(req.body.scores)) {
        if (kompObj && typeof kompObj === 'object') {
          for (const [idKomp, val] of Object.entries(kompObj)) {
            if (val !== '' && val !== null && val !== undefined) {
              entries.push({
                id_siswa: Number(idSiswa),
                id_komponen_nilai: Number(idKomp),
                nilai: val
              });
            }
          }
        }
      }
    }

    const saved = await GradeService.saveGrades({
      id_guru,
      id_kelas,
      id_mata_pelajaran,
      id_semester,
      entries
    });

    if (wantsJson(req)) {
      return res.status(200).json({
        sukses: true,
        pesan: 'Data nilai siswa berhasil disimpan.',
        data: saved
      });
    }

    req.session.flash = { success: 'Data nilai siswa berhasil disimpan.' };
    return res.redirect(`/nilai?kelas=${id_kelas}&mapel=${id_mata_pelajaran}&semester=${id_semester}`);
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

// GET /nilai/rekap?siswa=&semester= (Sesuai peran) — FR-09
exports.getRekapNilai = async (req, res) => {
  try {
    const semAktif = await Semester.findOne({ where: { aktif: 1 } });
    const id_semester = Number(req.query.semester || (semAktif ? semAktif.id_semester : 1));
    let id_siswa = Number(req.query.siswa || 0);

    if (req.user.role === 'siswa') {
      if (id_siswa && Number(id_siswa) !== Number(req.user.id_siswa)) {
        return res.status(403).json({
          sukses: false,
          pesan: 'Akses Ditolak: Siswa hanya dapat melihat rekap nilainya sendiri.'
        });
      }
      id_siswa = req.user.id_siswa;
    } else if (req.user.role === 'orang_tua') {
      const anak = await Siswa.findByPk(id_siswa);
      if (!anak || Number(anak.id_orang_tua) !== Number(req.user.id_orang_tua)) {
        return res.status(403).json({
          sukses: false,
          pesan: 'Akses Ditolak: Anda hanya dapat melihat rekap nilai anak yang terhubung.'
        });
      }
    }

    if (!id_siswa && req.query.kelas && req.query.mapel) {
      const grid = await GradeService.getClassGradeGrid({
        id_kelas: Number(req.query.kelas),
        id_mata_pelajaran: Number(req.query.mapel),
        id_semester
      });
      return res.json({ sukses: true, data: grid });
    }

    const recap = await GradeService.getStudentGradeRecap({
      id_siswa,
      id_semester
    });

    return res.json({
      sukses: true,
      data: recap
    });
  } catch (err) {
    return res.status(err.status || 400).json({
      sukses: false,
      pesan: err.message
    });
  }
};
