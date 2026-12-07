const GradeService = require('../services/GradeService');
const {
  Kelas,
  Semester,
  DetailKelas,
  Siswa,
  MataPelajaran,
  Guru,
  User,
  KomponenNilai,
  Nilai
} = require('../models');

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

async function enrichPenugasanStats(penugasanRawList, id_semester) {
  if (!penugasanRawList.length) return [];

  const semuaKomponen = await KomponenNilai.findAll({
    where: { id_semester: Number(id_semester) },
    attributes: ['id_komponen_nilai', 'id_mata_pelajaran']
  });

  return Promise.all(
    penugasanRawList.map(async (p) => {
      const siswaAktif = await Siswa.findAll({
        where: { id_kelas: p.id_kelas, status: 'aktif' },
        attributes: ['id_siswa']
      });
      const siswaIds = siswaAktif.map((s) => s.id_siswa);
      const kompIds = semuaKomponen
        .filter((k) => Number(k.id_mata_pelajaran) === Number(p.id_mata_pelajaran))
        .map((k) => k.id_komponen_nilai);

      const targetSel = siswaIds.length * kompIds.length;
      const terisiSel =
        siswaIds.length && kompIds.length
          ? await Nilai.count({
              where: {
                id_siswa: siswaIds,
                id_komponen_nilai: kompIds
              }
            })
          : 0;

      const plain = p.toJSON ? p.toJSON() : { ...p };
      plain.jumlah_siswa = siswaIds.length;
      plain.jumlah_komponen = kompIds.length;
      plain.terisi_sel = terisiSel;
      plain.target_sel = targetSel;
      plain.persentase_terisi = targetSel > 0 ? Math.round((terisiSel / targetSel) * 100) : null;
      plain.nama_guru = plain.guru && plain.guru.user ? plain.guru.user.nama : null;
      return plain;
    })
  );
}

// GET /nilai?kelas=&mapel=&semester= (Guru Mapel, Wali Kelas, Admin) - FR-07 & AC-05
exports.getNilaiGrid = async (req, res) => {
  try {
    const semAktif = await Semester.findOne({ where: { aktif: 1 } });
    const id_semester = Number(req.query.semester || (semAktif ? semAktif.id_semester : 1));
    const semTerpilih =
      semAktif && Number(semAktif.id_semester) === id_semester
        ? semAktif
        : (await Semester.findByPk(id_semester)) || semAktif;
    const semesterLabel = semTerpilih
      ? `${semTerpilih.semester} ${semTerpilih.tahun_ajaran}`
      : 'Ganjil 2026/2027';

    const id_kelas = Number(req.query.kelas || 0);
    const id_mata_pelajaran = Number(req.query.mapel || 0);
    const isAdminUser = req.user && req.user.role === 'admin';

    const includePenugasan = [
      { model: Kelas, as: 'kelas' },
      { model: MataPelajaran, as: 'mataPelajaran' },
      {
        model: Guru,
        as: 'guru',
        include: [{ model: User, as: 'user', attributes: ['nama'] }]
      }
    ];

    const daftarPenugasanRaw =
      req.user.role === 'guru'
        ? await DetailKelas.findAll({
            where: { id_guru: req.user.id_guru, id_semester },
            include: includePenugasan,
            order: [['id_kelas', 'ASC'], ['id_mata_pelajaran', 'ASC']]
          })
        : await DetailKelas.findAll({
            where: { id_semester },
            include: includePenugasan,
            order: [['id_kelas', 'ASC'], ['id_mata_pelajaran', 'ASC']]
          });

    const daftarPenugasan = await enrichPenugasanStats(daftarPenugasanRaw, id_semester);

    // Jika guru juga merupakan Wali Kelas, tampilkan daftar mapel lain di kelas binaannya sebagai pantauan baca saja
    let penugasanWaliKelas = [];
    if (req.user.role === 'guru' && req.user.id_guru) {
      const kelasWaliList = await Kelas.findAll({
        where: { id_wali_kelas: req.user.id_guru },
        attributes: ['id_kelas']
      });
      const kelasWaliIds = kelasWaliList.map((k) => k.id_kelas);
      if (kelasWaliIds.length > 0) {
        const waliRaw = await DetailKelas.findAll({
          where: {
            id_kelas: kelasWaliIds,
            id_semester
          },
          include: includePenugasan,
          order: [['id_kelas', 'ASC'], ['id_mata_pelajaran', 'ASC']]
        });
        const nonSelfWaliRaw = waliRaw.filter((p) => Number(p.id_guru) !== Number(req.user.id_guru));
        penugasanWaliKelas = await enrichPenugasanStats(nonSelfWaliRaw, id_semester);
      }
    }

    // HALAMAN 1: Jika belum memilih kelas & mapel, tampilkan halaman Pilihan Kelas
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
        title: isAdminUser
          ? 'Pantau Nilai Siswa | SIMNILAI'
          : 'Pilih Kelas & Mata Pelajaran | SIMNILAI',
        id_semester,
        semesterLabel,
        daftarPenugasan,
        penugasanWaliKelas,
        isAdminReadOnly: isAdminUser
      });
    }

    // HALAMAN 2: Verifikasi hak akses (AC-05) lalu tampilkan Tabel Nilai Siswa
    const [kelasObj, mapelObj, penugasanAktif] = await Promise.all([
      Kelas.findByPk(id_kelas),
      MataPelajaran.findByPk(id_mata_pelajaran),
      DetailKelas.findOne({
        where: { id_kelas, id_mata_pelajaran, id_semester },
        include: [
          {
            model: Guru,
            as: 'guru',
            include: [{ model: User, as: 'user', attributes: ['nama'] }]
          }
        ]
      })
    ]);

    const isWaliKelas = Boolean(
      req.user.role === 'guru' &&
        kelasObj &&
        Number(kelasObj.id_wali_kelas) === Number(req.user.id_guru)
    );
    const isGuruPengampu = Boolean(
      req.user.role === 'guru' &&
        penugasanAktif &&
        Number(penugasanAktif.id_guru) === Number(req.user.id_guru)
    );

    if (req.user.role === 'guru' && !isWaliKelas && !isGuruPengampu) {
      await GradeService.verifyTeacherAssignment({
        id_guru: req.user.id_guru,
        id_kelas,
        id_mata_pelajaran,
        id_semester
      });
    }

    const canEditScores = isGuruPengampu;
    const namaGuruPengampu =
      penugasanAktif && penugasanAktif.guru && penugasanAktif.guru.user
        ? penugasanAktif.guru.user.nama
        : null;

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
          canEditScores,
          namaGuruPengampu,
          ...grid
        }
      });
    }

    const cleanKelasName = kelasObj
      ? String(kelasObj.nama || '').split('\u2014')[0].trim()
      : `Kelas #${id_kelas}`;

    return res.render('guru/nilai/index', {
      title: `${canEditScores ? 'Input Nilai' : 'Pantau Nilai'} ${cleanKelasName} | SIMNILAI`,
      id_kelas,
      id_mata_pelajaran,
      id_semester,
      semesterLabel,
      namaKelas: kelasObj ? kelasObj.nama : `Kelas #${id_kelas}`,
      namaMapel: mapelObj ? mapelObj.nama : `Mapel #${id_mata_pelajaran}`,
      kodeMapel: mapelObj ? mapelObj.kode : '',
      canEditScores,
      isAdminReadOnly: isAdminUser,
      isWaliReadOnly: !canEditScores && isWaliKelas,
      namaGuruPengampu,
      daftarPenugasan,
      ...grid
    });
  } catch (err) {
    if (wantsJson(req)) {
      return res.status(err.status || 400).json({
        sukses: false,
        pesan: err.message
      });
    }
    if (err.status === 403) {
      return res.status(403).render('errors/403', {
        title: 'Akses Ditolak (403) | SIMNILAI',
        message: err.message
      });
    }
    if (req.session) {
      req.session.flash = { error: err.message };
    }
    return res.redirect('/nilai');
  }
};

// POST /nilai (Guru Mapel Pengampu) - FR-07, AC-04, AC-05
exports.postNilai = async (req, res) => {
  const id_kelas = Number(req.body.id_kelas || 0);
  const id_mata_pelajaran = Number(req.body.id_mata_pelajaran || 0);
  const id_semester = Number(req.body.id_semester || 1);
  const redirectTarget =
    id_kelas && id_mata_pelajaran
      ? `/nilai?kelas=${id_kelas}&mapel=${id_mata_pelajaran}&semester=${id_semester}`
      : '/nilai';

  try {
    const id_guru = req.user.id_guru;
    let entries = req.body.entries;
    let clearedEntries = [];

    if (!Array.isArray(entries)) {
      if (Array.isArray(req.body.scores)) {
        const err = new Error(
          'Format formulir nilai lama terdeteksi. Silakan muat ulang halaman ini terlebih dahulu lalu simpan kembali.'
        );
        err.status = 400;
        throw err;
      }

      if (req.body.scores && typeof req.body.scores === 'object') {
        entries = [];
        for (const [siswaKey, kompObj] of Object.entries(req.body.scores)) {
          const idSiswa = Number(String(siswaKey).replace(/^s_/, ''));
          if (!Number.isInteger(idSiswa) || idSiswa <= 0 || !kompObj || typeof kompObj !== 'object') {
            continue;
          }
          for (const [kompKey, rawVal] of Object.entries(kompObj)) {
            const idKomp = Number(String(kompKey).replace(/^k_/, ''));
            if (!Number.isInteger(idKomp) || idKomp <= 0) {
              continue;
            }
            const strVal = rawVal !== null && rawVal !== undefined ? String(rawVal).trim() : '';
            if (strVal !== '') {
              entries.push({
                id_siswa: idSiswa,
                id_komponen_nilai: idKomp,
                nilai: strVal
              });
            } else {
              clearedEntries.push({
                id_siswa: idSiswa,
                id_komponen_nilai: idKomp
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
      entries,
      clearedEntries
    });

    if (wantsJson(req)) {
      return res.status(200).json({
        sukses: true,
        pesan: 'Data nilai siswa berhasil disimpan.',
        data: saved
      });
    }

    const clearedCount = saved.clearedCount || 0;
    let flashMsg = `Data nilai siswa berhasil disimpan (${saved.length} komponen nilai tercatat).`;
    if (saved.length > 0 && clearedCount > 0) {
      flashMsg = `Data nilai berhasil disimpan (${saved.length} nilai tercatat, ${clearedCount} sel dikosongkan).`;
    } else if (saved.length === 0 && clearedCount > 0) {
      flashMsg = `Perubahan berhasil disimpan (${clearedCount} nilai dikosongkan).`;
    } else if (saved.length === 0 && clearedCount === 0) {
      flashMsg = 'Belum ada angka nilai yang diisi pada tabel.';
    }

    req.session.flash = { success: flashMsg };
    return res.redirect(redirectTarget);
  } catch (err) {
    if (wantsJson(req)) {
      return res.status(err.status || 400).json({
        sukses: false,
        pesan: err.message
      });
    }
    req.session.flash = { error: err.message };
    return res.redirect(redirectTarget);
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
