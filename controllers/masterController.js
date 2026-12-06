const bcrypt = require('bcryptjs');
const {
  sequelize,
  User,
  Guru,
  Kelas,
  Siswa,
  OrangTua,
  MataPelajaran,
  Semester,
  KomponenNilai,
  DetailKelas,
  Absensi,
  Nilai,
  Rapor
} = require('../models');
const GradeService = require('../services/GradeService');

function sendResponse(req, res, statusCode, payload, redirectUrl = null) {
  const accept = String(req.headers.accept || '');
  const isBrowserHtml = accept.includes('text/html') && !req.xhr && !req.path.startsWith('/api/');
  if (!isBrowserHtml || !redirectUrl) {
    return res.status(statusCode).json(payload);
  }
  if (req.session) {
    req.session.flash = payload.sukses
      ? { success: payload.pesan }
      : { error: payload.pesan };
  }
  return res.redirect(redirectUrl);
}

// ============================================================================
// GET /admin/master (Halaman UI Stitch: Manajemen Data Master Sekolah)
// ============================================================================
exports.renderMasterPage = async (req, res) => {
  try {
    const tab = req.query.tab || 'guru';
    const [guru, siswa, kelas, mapel, orangTua, semester, detailKelas, users, komponenNilai] = await Promise.all([
      Guru.findAll({
        include: [{ model: User, as: 'user', attributes: { exclude: ['password'] } }],
        order: [['id_guru', 'ASC']]
      }),
      Siswa.findAll({
        include: [
          { model: Kelas, as: 'kelas' },
          { model: OrangTua, as: 'orangTua' }
        ],
        order: [['nama', 'ASC']]
      }),
      Kelas.findAll({
        include: [
          {
            model: Guru,
            as: 'waliKelas',
            include: [{ model: User, as: 'user', attributes: ['nama', 'email'] }]
          }
        ],
        order: [['tingkat', 'ASC'], ['nama', 'ASC']]
      }),
      MataPelajaran.findAll({ order: [['kode', 'ASC']] }),
      OrangTua.findAll({
        include: [{ model: Siswa, as: 'anak' }],
        order: [['nama', 'ASC']]
      }),
      Semester.findAll({ order: [['id_semester', 'DESC']] }),
      DetailKelas.findAll({
        include: [
          { model: Guru, as: 'guru', include: [{ model: User, as: 'user', attributes: ['nama', 'email'] }] },
          { model: Kelas, as: 'kelas' },
          { model: MataPelajaran, as: 'mataPelajaran' },
          { model: Semester, as: 'semester' }
        ],
        order: [['id_kelas', 'ASC'], ['id_mata_pelajaran', 'ASC']]
      }),
      User.findAll({
        attributes: { exclude: ['password'] },
        order: [['id_users', 'ASC']]
      }),
      KomponenNilai.findAll({
        order: [['id_komponen_nilai', 'ASC']]
      })
    ]);

    return res.render('admin/master/index', {
      title: 'Manajemen Data Master Sekolah — SIMNILAI',
      tab,
      master: {
        guru,
        siswa,
        kelas,
        mapel,
        orangTua,
        semester,
        detailKelas,
        users,
        komponenNilai
      }
    });
  } catch (err) {
    return res.status(500).send(err.message);
  }
};

// ============================================================================
// CRUD /users (Admin) — FR-03
// ============================================================================
exports.listUsers = async (req, res) => {
  const data = await User.findAll({
    attributes: { exclude: ['password'] },
    order: [['id_users', 'ASC']]
  });
  return res.json({ sukses: true, data });
};


exports.createUser = async (req, res) => {
  try {
    const {
      nama,
      email,
      password,
      role,
      status_aktif,
      nip,
      nuptk,
      bidang_keahlian,
      status_kepegawaian,
      tanggal_masuk,
      no_hp,
      id_wali_kelas
    } = req.body;

    await sequelize.transaction(async (t) => {
      // 1. Membuat akun pengguna
      const created = await User.create({
        nama,
        email,
        password: bcrypt.hashSync(String(password || '123456'), 10),
        role,
        status_aktif: status_aktif !== undefined
          ? Number(status_aktif)
          : 1
      }, { transaction: t });

      // 2. Jika role guru, buat profil guru juga
      if (role === 'guru') {
        const guruBaru = await Guru.create({
          id_users: created.id_users,
          nip: nip || null,
          nuptk: nuptk || null,
          bidang_keahlian: bidang_keahlian || null,
          status_kepegawaian: status_kepegawaian || null,
          tanggal_masuk: tanggal_masuk || null,
          no_hp: no_hp || null
        }, { transaction: t });

        // 3. Opsional: langsung tugaskan guru baru sebagai wali kelas.
        if (id_wali_kelas) {
          const idKelas = Number(id_wali_kelas);
          if (!Number.isInteger(idKelas) || idKelas <= 0) {
            throw new Error('Kelas wali yang dipilih tidak valid.');
          }
          const kelasWali = await Kelas.findByPk(idKelas, { transaction: t });
          if (!kelasWali) {
            throw new Error('Kelas wali yang dipilih tidak ditemukan.');
          }
          await kelasWali.update({ id_wali_kelas: guruBaru.id_guru }, { transaction: t });
        }
      }
    });

    return sendResponse(
      req,
      res,
      201,
      {
        sukses: true,
        pesan: role === 'guru'
          ? 'Akun dan data guru berhasil dibuat.'
          : 'Akun pengguna berhasil dibuat.'
      },
      role === 'guru' ? '/admin/master?tab=guru' : '/admin/master?tab=users'
    );

  } catch (err) {
    return sendResponse(
      req,
      res,
      400,
      { sukses: false, pesan: err.message },
      '/admin/master?tab=users'
    );
  }
};


exports.updateUser = async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return sendResponse(req, res, 404, { sukses: false, pesan: 'Akun tidak ditemukan.' }, '/admin/master?tab=users');
    const updates = {
      nama: req.body.nama ?? user.nama,
      email: req.body.email ?? user.email,
      role: req.body.role ?? user.role,
      status_aktif: req.body.status_aktif !== undefined ? Number(req.body.status_aktif) : user.status_aktif
    };
    if (req.body.password && String(req.body.password).trim() !== '') {
      updates.password = bcrypt.hashSync(String(req.body.password), 10);
    }
    await user.update(updates);
    const out = user.toJSON();
    delete out.password;
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Akun berhasil diperbarui.', data: out }, '/admin/master?tab=users');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=users');
  }
};

exports.deleteUser = async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return sendResponse(req, res, 404, { sukses: false, pesan: 'Akun tidak ditemukan.' }, '/admin/master?tab=users');

    // Akun guru memiliki profil dan riwayat akademik; hapus lewat tab Data Guru
    // agar profil guru ikut terhapus secara terkendali (bukan cascade diam-diam).
    const profilGuru = await Guru.findOne({ where: { id_users: user.id_users } });
    if (user.role === 'guru' || profilGuru) {
      return sendResponse(
        req,
        res,
        400,
        {
          sukses: false,
          pesan: 'Akun guru tidak dapat dihapus dari tab Akun Pengguna. Nonaktifkan akun ini, atau hapus melalui tab Data Guru agar profil dan riwayatnya ikut terkelola.'
        },
        '/admin/master?tab=users'
      );
    }

    await user.destroy();
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Akun berhasil dihapus.' }, '/admin/master?tab=users');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=users');
  }
};

// ============================================================================
// CRUD /guru (Admin) — FR-03
// ============================================================================
exports.listGuru = async (req, res) => {
  const data = await Guru.findAll({
    include: [{ model: User, as: 'user', attributes: { exclude: ['password'] } }],
    order: [['id_guru', 'ASC']]
  });
  return res.json({ sukses: true, data });
};

exports.createGuru = async (req, res) => {
  try {
    const created = await Guru.create({
      id_users: Number(req.body.id_users),
      nuptk: req.body.nuptk || null,
      nip: req.body.nip || null,
      bidang_keahlian: req.body.bidang_keahlian || null,
      status_kepegawaian: req.body.status_kepegawaian || null,
      tanggal_masuk: req.body.tanggal_masuk || null,
      no_hp: req.body.no_hp || null
    });
    return sendResponse(req, res, 201, { sukses: true, pesan: 'Data guru berhasil ditambahkan.', data: created }, '/admin/master?tab=guru');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=guru');
  }
};

exports.updateGuru = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const guru = await Guru.findByPk(req.params.id, {
      include: [{ model: User, as: 'user' }],
      transaction: t
    });
    if (!guru) {
      await t.rollback();
      return sendResponse(
        req,
        res,
        404,
        { sukses: false, pesan: 'Data guru tidak ditemukan.' },
        '/admin/master?tab=guru'
      );
    }

    await guru.update(
      {
        nuptk: req.body.nuptk ? String(req.body.nuptk).trim() : null,
        nip: req.body.nip ? String(req.body.nip).trim() : null,
        bidang_keahlian: req.body.bidang_keahlian ? String(req.body.bidang_keahlian).trim() : null,
        status_kepegawaian: req.body.status_kepegawaian || null,
        tanggal_masuk: req.body.tanggal_masuk || null,
        no_hp: req.body.no_hp ? String(req.body.no_hp).trim() : null
      },
      { transaction: t }
    );

    if (guru.id_users) {
      const userUpdates = {};
      if (req.body.nama !== undefined && String(req.body.nama).trim() !== '') {
        userUpdates.nama = String(req.body.nama).trim();
      }
      if (req.body.email !== undefined && String(req.body.email).trim() !== '') {
        userUpdates.email = String(req.body.email).trim();
      }
      if (req.body.password && String(req.body.password).trim() !== '') {
        userUpdates.password = bcrypt.hashSync(String(req.body.password), 10);
      }
      if (Object.keys(userUpdates).length > 0) {
        await User.update(userUpdates, { where: { id_users: guru.id_users }, transaction: t });
      }
    }

    // Sinkronkan penugasan wali kelas bila field dikirim dari form edit guru.
    // Satu guru hanya menjadi wali untuk satu kelas.
    if (req.body.id_wali_kelas !== undefined) {
      const idWali = req.body.id_wali_kelas ? Number(req.body.id_wali_kelas) : null;
      await Kelas.update(
        { id_wali_kelas: null },
        { where: { id_wali_kelas: guru.id_guru }, transaction: t }
      );
      if (idWali) {
        if (!Number.isInteger(idWali) || idWali <= 0) {
          throw new Error('Kelas wali yang dipilih tidak valid.');
        }
        const kelasWali = await Kelas.findByPk(idWali, { transaction: t });
        if (!kelasWali) {
          throw new Error('Kelas wali yang dipilih tidak ditemukan.');
        }
        await kelasWali.update({ id_wali_kelas: guru.id_guru }, { transaction: t });
      }
    }

    await t.commit();
    return sendResponse(
      req,
      res,
      200,
      { sukses: true, pesan: 'Data guru berhasil diperbarui.', data: guru },
      '/admin/master?tab=guru'
    );
  } catch (err) {
    await t.rollback();
    return sendResponse(
      req,
      res,
      400,
      { sukses: false, pesan: err.message },
      '/admin/master?tab=guru'
    );
  }
};

exports.deleteGuru = async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const guru = await Guru.findByPk(req.params.id, { transaction: t });
    if (!guru) {
      await t.rollback();
      return sendResponse(
        req,
        res,
        404,
        { sukses: false, pesan: 'Data guru tidak ditemukan.' },
        '/admin/master?tab=guru'
      );
    }

    // Cegah penghapusan berantai: guru yang masih terhubung ke kelas/penugasan/
    // nilai/rapor/absensi tidak boleh dihapus, karena relasi DB memakai CASCADE.
    const [jumlahKelas, jumlahPenugasan, jumlahNilai, jumlahRapor, jumlahAbsensi] = await Promise.all([
      Kelas.count({ where: { id_wali_kelas: guru.id_guru }, transaction: t }),
      DetailKelas.count({ where: { id_guru: guru.id_guru }, transaction: t }),
      Nilai.count({ where: { id_guru: guru.id_guru }, transaction: t }),
      Rapor.count({ where: { id_guru: guru.id_guru }, transaction: t }),
      Absensi.count({ where: { id_wali_kelas: guru.id_guru }, transaction: t })
    ]);

    const keterkaitan = [
      jumlahKelas && `${jumlahKelas} kelas sebagai wali`,
      jumlahPenugasan && `${jumlahPenugasan} penugasan mengajar`,
      jumlahNilai && `${jumlahNilai} nilai`,
      jumlahRapor && `${jumlahRapor} rapor`,
      jumlahAbsensi && `${jumlahAbsensi} catatan absensi`
    ].filter(Boolean);

    if (keterkaitan.length > 0) {
      await t.rollback();
      return sendResponse(
        req,
        res,
        400,
        {
          sukses: false,
          pesan: `Data guru tidak dapat dihapus karena masih terkait dengan ${keterkaitan.join(', ')}. Nonaktifkan akun guru ini alih-alih menghapusnya.`
        },
        '/admin/master?tab=guru'
      );
    }

    const idUsers = guru.id_users;
    await guru.destroy({ transaction: t });
    if (idUsers) {
      await User.destroy({ where: { id_users: idUsers }, transaction: t });
    }
    await t.commit();
    return sendResponse(
      req,
      res,
      200,
      { sukses: true, pesan: 'Data guru berhasil dihapus.' },
      '/admin/master?tab=guru'
    );
  } catch (err) {
    await t.rollback();
    return sendResponse(
      req,
      res,
      400,
      { sukses: false, pesan: 'Gagal menghapus guru: ' + err.message },
      '/admin/master?tab=guru'
    );
  }
};

// ============================================================================
// CRUD /kelas (Admin) — FR-03 & FR-04 (Wali Kelas)
// ============================================================================
exports.listKelas = async (req, res) => {
  const data = await Kelas.findAll({
    include: [
      {
        model: Guru,
        as: 'waliKelas',
        include: [{ model: User, as: 'user', attributes: ['nama', 'email'] }]
      }
    ],
    order: [['tingkat', 'ASC'], ['nama', 'ASC']]
  });
  return res.json({ sukses: true, data });
};

exports.createKelas = async (req, res) => {
  try {
    const created = await Kelas.create({
      nama: req.body.nama,
      tingkat: Number(req.body.tingkat),
      id_wali_kelas: req.body.id_wali_kelas ? Number(req.body.id_wali_kelas) : null
    });
    return sendResponse(req, res, 201, { sukses: true, pesan: 'Kelas berhasil ditambahkan.', data: created }, '/admin/master?tab=kelas');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=kelas');
  }
};

exports.updateKelas = async (req, res) => {
  try {
    const kelas = await Kelas.findByPk(req.params.id);
    if (!kelas) return sendResponse(req, res, 404, { sukses: false, pesan: 'Kelas tidak ditemukan.' }, '/admin/master?tab=kelas');
    await kelas.update({
      nama: req.body.nama ?? kelas.nama,
      tingkat: req.body.tingkat !== undefined ? Number(req.body.tingkat) : kelas.tingkat,
      id_wali_kelas:
        req.body.id_wali_kelas !== undefined
          ? req.body.id_wali_kelas
            ? Number(req.body.id_wali_kelas)
            : null
          : kelas.id_wali_kelas
    });
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Kelas berhasil diperbarui.', data: kelas }, '/admin/master?tab=kelas');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=kelas');
  }
};

exports.deleteKelas = async (req, res) => {
  try {
    const kelas = await Kelas.findByPk(req.params.id);
    if (!kelas) return sendResponse(req, res, 404, { sukses: false, pesan: 'Kelas tidak ditemukan.' }, '/admin/master?tab=kelas');

    // Relasi siswa/absensi/penugasan memakai ON DELETE CASCADE: tanpa pengaman,
    // menghapus satu kelas akan menghapus seluruh data akademik di dalamnya.
    const [jumlahSiswa, jumlahPenugasan, jumlahAbsensi] = await Promise.all([
      Siswa.count({ where: { id_kelas: kelas.id_kelas } }),
      DetailKelas.count({ where: { id_kelas: kelas.id_kelas } }),
      Absensi.count({ where: { id_kelas: kelas.id_kelas } })
    ]);

    const keterkaitan = [
      jumlahSiswa && `${jumlahSiswa} siswa`,
      jumlahPenugasan && `${jumlahPenugasan} penugasan guru`,
      jumlahAbsensi && `${jumlahAbsensi} catatan absensi`
    ].filter(Boolean);

    if (keterkaitan.length > 0) {
      return sendResponse(
        req,
        res,
        400,
        {
          sukses: false,
          pesan: `Kelas tidak dapat dihapus karena masih memiliki ${keterkaitan.join(', ')}. Pindahkan atau hapus data terkait terlebih dahulu.`
        },
        '/admin/master?tab=kelas'
      );
    }

    await kelas.destroy();
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Kelas berhasil dihapus.' }, '/admin/master?tab=kelas');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: 'Gagal menghapus kelas: ' + err.message }, '/admin/master?tab=kelas');
  }
};

// ============================================================================
// CRUD /siswa (Admin) — FR-03
// ============================================================================
exports.listSiswa = async (req, res) => {
  const whereClause = {};
  if (req.query.kelas) whereClause.id_kelas = Number(req.query.kelas);
  const data = await Siswa.findAll({
    where: whereClause,
    include: [
      { model: Kelas, as: 'kelas' },
      { model: OrangTua, as: 'orangTua' }
    ],
    order: [['nama', 'ASC']]
  });
  return res.json({ sukses: true, data });
};

exports.createSiswa = async (req, res) => {
  try {
    const created = await Siswa.create({
      nis: req.body.nis,
      nisn: req.body.nisn || null,
      nama: req.body.nama,
      jenis_kelamin: req.body.jenis_kelamin,
      tanggal_lahir: req.body.tanggal_lahir,
      id_kelas: Number(req.body.id_kelas),
      id_orang_tua: req.body.id_orang_tua ? Number(req.body.id_orang_tua) : null,
      status: req.body.status || 'aktif'
    });
    return sendResponse(req, res, 201, { sukses: true, pesan: 'Data siswa berhasil ditambahkan.', data: created }, `/admin/master?tab=siswa&kelas=${created.id_kelas}`);
  } catch (err) {
    const klsParam = req.body.id_kelas ? `&kelas=${req.body.id_kelas}` : '';
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, `/admin/master?tab=siswa${klsParam}`);
  }
};

exports.updateSiswa = async (req, res) => {
  try {
    const siswa = await Siswa.findByPk(req.params.id);

    if (!siswa) {
      return sendResponse(
        req,
        res,
        404,
        {
          sukses: false,
          pesan: 'Data siswa tidak ditemukan.'
        },
        '/admin/master?tab=siswa'
      );
    }

    await siswa.update({
      nis: req.body.nis !== undefined
        ? String(req.body.nis).trim()
        : siswa.nis,

      nisn: req.body.nisn !== undefined
        ? (String(req.body.nisn).trim() || null)
        : siswa.nisn,

      nama: req.body.nama !== undefined
        ? String(req.body.nama).trim()
        : siswa.nama,

      jenis_kelamin: req.body.jenis_kelamin ?? siswa.jenis_kelamin,

      tanggal_lahir: req.body.tanggal_lahir !== undefined
        ? (req.body.tanggal_lahir || null)
        : siswa.tanggal_lahir,

      id_kelas: req.body.id_kelas !== undefined
        ? Number(req.body.id_kelas)
        : siswa.id_kelas,

      id_orang_tua: req.body.id_orang_tua !== undefined
        ? (req.body.id_orang_tua ? Number(req.body.id_orang_tua) : null)
        : siswa.id_orang_tua,

      status: req.body.status ?? siswa.status
    });

    return sendResponse(
      req,
      res,
      200,
      {
        sukses: true,
        pesan: 'Data siswa berhasil diperbarui.',
        data: siswa
      },
      `/admin/master?tab=siswa&kelas=${siswa.id_kelas}`
    );

  } catch (err) {
    const klsParam = req.body.id_kelas ? `&kelas=${req.body.id_kelas}` : '';
    return sendResponse(
      req,
      res,
      400,
      {
        sukses: false,
        pesan: err.message
      },
      `/admin/master?tab=siswa${klsParam}`
    );
  }
};

exports.deleteSiswa = async (req, res) => {
  try {
    const siswa = await Siswa.findByPk(req.params.id);

    if (!siswa) {
      return sendResponse(
        req,
        res,
        404,
        {
          sukses: false,
          pesan: 'Data siswa tidak ditemukan.'
        },
        '/admin/master?tab=siswa'
      );
    }

    const idKelasSiswa = siswa.id_kelas;

    // Siswa yang sudah punya riwayat akademik tidak dihapus permanen; gunakan status.
    const [jumlahAbsensi, jumlahNilai, jumlahRapor] = await Promise.all([
      Absensi.count({ where: { id_siswa: siswa.id_siswa } }),
      Nilai.count({ where: { id_siswa: siswa.id_siswa } }),
      Rapor.count({ where: { id_siswa: siswa.id_siswa } })
    ]);

    const keterkaitan = [
      jumlahAbsensi && `${jumlahAbsensi} catatan absensi`,
      jumlahNilai && `${jumlahNilai} nilai`,
      jumlahRapor && `${jumlahRapor} rapor`
    ].filter(Boolean);

    if (keterkaitan.length > 0) {
      return sendResponse(
        req,
        res,
        400,
        {
          sukses: false,
          pesan: `Siswa tidak dapat dihapus karena memiliki ${keterkaitan.join(', ')}. Ubah status siswa menjadi "keluar" atau "lulus" agar riwayat tetap tersimpan.`
        },
        `/admin/master?tab=siswa&kelas=${idKelasSiswa}`
      );
    }

    await siswa.destroy();

    return sendResponse(
      req,
      res,
      200,
      {
        sukses: true,
        pesan: 'Data siswa berhasil dihapus.'
      },
      `/admin/master?tab=siswa&kelas=${idKelasSiswa}`
    );

  } catch (err) {
    return sendResponse(
      req,
      res,
      400,
      {
        sukses: false,
        pesan: 'Gagal menghapus data siswa: ' + err.message
      },
      '/admin/master?tab=siswa'
    );
  }
};

// ============================================================================
// CRUD /orang-tua (Admin) — FR-03
// ============================================================================
exports.listOrangTua = async (req, res) => {
  const data = await OrangTua.findAll({
    include: [{ model: Siswa, as: 'anak' }],
    order: [['nama', 'ASC']]
  });
  return res.json({ sukses: true, data });
};

exports.createOrangTua = async (req, res) => {
  try {
    const created = await OrangTua.create({
      nama: req.body.nama,
      email: req.body.email || null,
      no_hp: req.body.no_hp || null
    });
    return sendResponse(req, res, 201, { sukses: true, pesan: 'Data orang tua berhasil ditambahkan.', data: created }, '/admin/master?tab=ortu');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=ortu');
  }
};

exports.updateOrangTua = async (req, res) => {
  try {
    const ortu = await OrangTua.findByPk(req.params.id);
    if (!ortu) return sendResponse(req, res, 404, { sukses: false, pesan: 'Data orang tua tidak ditemukan.' }, '/admin/master?tab=ortu');
    await ortu.update({
      nama: req.body.nama ?? ortu.nama,
      email: req.body.email !== undefined ? (req.body.email || null) : ortu.email,
      no_hp: req.body.no_hp !== undefined ? (req.body.no_hp || null) : ortu.no_hp
    });
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Data orang tua berhasil diperbarui.', data: ortu }, '/admin/master?tab=ortu');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=ortu');
  }
};

exports.deleteOrangTua = async (req, res) => {
  try {
    const ortu = await OrangTua.findByPk(req.params.id);
    if (!ortu) return sendResponse(req, res, 404, { sukses: false, pesan: 'Data orang tua tidak ditemukan.' }, '/admin/master?tab=ortu');
    await ortu.destroy();
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Data orang tua berhasil dihapus.' }, '/admin/master?tab=ortu');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=ortu');
  }
};

// ============================================================================
// CRUD /mata-pelajaran (Admin) — FR-03
// ============================================================================
exports.listMataPelajaran = async (req, res) => {
  const data = await MataPelajaran.findAll({ order: [['kode', 'ASC']] });
  return res.json({ sukses: true, data });
};

exports.createMataPelajaran = async (req, res) => {
  try {
    const created = await MataPelajaran.create({
      kode: req.body.kode,
      nama: req.body.nama,
      kelompok: req.body.kelompok || null
    });
    return sendResponse(req, res, 201, { sukses: true, pesan: 'Mata pelajaran berhasil ditambahkan.', data: created }, '/admin/master?tab=mapel');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=mapel');
  }
};

exports.updateMataPelajaran = async (req, res) => {
  try {
    const mapel = await MataPelajaran.findByPk(req.params.id);
    if (!mapel) return sendResponse(req, res, 404, { sukses: false, pesan: 'Mata pelajaran tidak ditemukan.' }, '/admin/master?tab=mapel');
    await mapel.update({
      kode: req.body.kode ?? mapel.kode,
      nama: req.body.nama ?? mapel.nama,
      kelompok: req.body.kelompok !== undefined ? (req.body.kelompok || null) : mapel.kelompok
    });
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Mata pelajaran berhasil diperbarui.', data: mapel }, '/admin/master?tab=mapel');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=mapel');
  }
};

exports.deleteMataPelajaran = async (req, res) => {
  try {
    const mapel = await MataPelajaran.findByPk(req.params.id);
    if (!mapel) return sendResponse(req, res, 404, { sukses: false, pesan: 'Mata pelajaran tidak ditemukan.' }, '/admin/master?tab=mapel');

    // detail_kelas & komponen_nilai memakai CASCADE, dan komponen_nilai turun ke nilai.
    const [jumlahPenugasan, jumlahKomponen] = await Promise.all([
      DetailKelas.count({ where: { id_mata_pelajaran: mapel.id_mata_pelajaran } }),
      KomponenNilai.count({ where: { id_mata_pelajaran: mapel.id_mata_pelajaran } })
    ]);

    if (jumlahPenugasan + jumlahKomponen > 0) {
      return sendResponse(
        req,
        res,
        400,
        {
          sukses: false,
          pesan: `Mata pelajaran tidak dapat dihapus karena masih memiliki ${jumlahPenugasan} penugasan guru dan ${jumlahKomponen} komponen nilai. Hapus data terkait terlebih dahulu.`
        },
        '/admin/master?tab=mapel'
      );
    }

    await mapel.destroy();
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Mata pelajaran berhasil dihapus.' }, '/admin/master?tab=mapel');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: 'Gagal menghapus mata pelajaran: ' + err.message }, '/admin/master?tab=mapel');
  }
};

// ============================================================================
// CRUD /semester (Admin) — FR-03 (Hanya satu baris aktif = 1)
// ============================================================================
exports.listSemester = async (req, res) => {
  const data = await Semester.findAll({ order: [['id_semester', 'DESC']] });
  return res.json({ sukses: true, data });
};

exports.createSemester = async (req, res) => {
  try {
    const isAktif = Number(req.body.aktif) === 1 ? 1 : 0;
    let created;
    await sequelize.transaction(async (t) => {
      if (isAktif === 1) {
        await Semester.update({ aktif: 0 }, { where: {}, transaction: t });
      }
      created = await Semester.create(
        {
          tahun_ajaran: req.body.tahun_ajaran,
          semester: req.body.semester,
          mulai: req.body.mulai || null,
          selesai: req.body.selesai || null,
          aktif: isAktif
        },
        { transaction: t }
      );
    });
    return sendResponse(req, res, 201, { sukses: true, pesan: 'Semester berhasil ditambahkan.', data: created }, '/admin/master?tab=semester');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=semester');
  }
};

exports.updateSemester = async (req, res) => {
  try {
    const sem = await Semester.findByPk(req.params.id);
    if (!sem) return sendResponse(req, res, 404, { sukses: false, pesan: 'Semester tidak ditemukan.' }, '/admin/master?tab=semester');

    const isAktif = req.body.aktif !== undefined ? (Number(req.body.aktif) === 1 ? 1 : 0) : sem.aktif;
    await sequelize.transaction(async (t) => {
      if (isAktif === 1) {
        await Semester.update({ aktif: 0 }, { where: {}, transaction: t });
      }
      await sem.update(
        {
          tahun_ajaran: req.body.tahun_ajaran ?? sem.tahun_ajaran,
          semester: req.body.semester ?? sem.semester,
          mulai: req.body.mulai !== undefined ? (req.body.mulai || null) : sem.mulai,
          selesai: req.body.selesai !== undefined ? (req.body.selesai || null) : sem.selesai,
          aktif: isAktif
        },
        { transaction: t }
      );
    });
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Semester berhasil diperbarui.', data: sem }, '/admin/master?tab=semester');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, '/admin/master?tab=semester');
  }
};

exports.deleteSemester = async (req, res) => {
  try {
    const sem = await Semester.findByPk(req.params.id);
    if (!sem) return sendResponse(req, res, 404, { sukses: false, pesan: 'Semester tidak ditemukan.' }, '/admin/master?tab=semester');

    // detail_kelas, komponen_nilai, dan rapor memakai CASCADE.
    const [jumlahPenugasan, jumlahKomponen, jumlahRapor] = await Promise.all([
      DetailKelas.count({ where: { id_semester: sem.id_semester } }),
      KomponenNilai.count({ where: { id_semester: sem.id_semester } }),
      Rapor.count({ where: { id_semester: sem.id_semester } })
    ]);

    if (jumlahPenugasan + jumlahKomponen + jumlahRapor > 0) {
      return sendResponse(
        req,
        res,
        400,
        {
          sukses: false,
          pesan: `Semester tidak dapat dihapus karena masih memiliki ${jumlahPenugasan} penugasan guru, ${jumlahKomponen} komponen nilai, dan ${jumlahRapor} rapor. Hapus data terkait terlebih dahulu.`
        },
        '/admin/master?tab=semester'
      );
    }

    await sem.destroy();
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Semester berhasil dihapus.' }, '/admin/master?tab=semester');
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: 'Gagal menghapus semester: ' + err.message }, '/admin/master?tab=semester');
  }
};

// ============================================================================
// CRUD /komponen-nilai (Admin, Guru) — FR-08
// ============================================================================
exports.listKomponenNilai = async (req, res) => {
  const whereClause = {};
  if (req.query.mapel) whereClause.id_mata_pelajaran = Number(req.query.mapel);
  if (req.query.semester) whereClause.id_semester = Number(req.query.semester);

  const data = await KomponenNilai.findAll({
    where: whereClause,
    include: [
      { model: MataPelajaran, as: 'mataPelajaran' },
      { model: Semester, as: 'semester' }
    ],
    order: [['id_mata_pelajaran', 'ASC'], ['id_komponen_nilai', 'ASC']]
  });
  return res.json({ sukses: true, data });
};

exports.saveKomponenNilai = async (req, res) => {
  try {
    let components = req.body.components;
    if (!Array.isArray(components) && Array.isArray(req.body.comp_nama)) {
      const ids = Array.isArray(req.body.comp_id) ? req.body.comp_id : [];
      const bobots = Array.isArray(req.body.comp_bobot) ? req.body.comp_bobot : [];
      components = req.body.comp_nama.map((nama, idx) => ({
        id_komponen_nilai: ids[idx] ? Number(ids[idx]) : null,
        nama,
        bobot: Number(bobots[idx] || 0)
      }));
    }
    const redirectBack = req.body.redirect_to
      ? req.body.redirect_to
      : (req.body.id_kelas
        ? `/nilai?kelas=${req.body.id_kelas}&mapel=${req.body.id_mata_pelajaran}&semester=${req.body.id_semester}`
        : null);

    if (Array.isArray(components)) {
      const saved = await GradeService.saveComponents({
        id_mata_pelajaran: req.body.id_mata_pelajaran,
        id_semester: req.body.id_semester,
        components
      });
      return sendResponse(req, res, 200, { sukses: true, pesan: 'Komponen dan bobot nilai berhasil disimpan.', data: saved }, redirectBack);
    }
    const created = await KomponenNilai.create({
      id_mata_pelajaran: Number(req.body.id_mata_pelajaran),
      id_semester: Number(req.body.id_semester),
      nama: req.body.nama,
      bobot: Number(req.body.bobot || 0)
    });
    return sendResponse(req, res, 201, { sukses: true, pesan: 'Komponen nilai berhasil dibuat.', data: created }, redirectBack);
  } catch (err) {
    const redirectBack = req.body.redirect_to
      ? req.body.redirect_to
      : (req.body.id_kelas
        ? `/nilai?kelas=${req.body.id_kelas}&mapel=${req.body.id_mata_pelajaran}&semester=${req.body.id_semester}`
        : '/nilai');
    return sendResponse(req, res, err.status || 400, { sukses: false, pesan: err.message }, redirectBack);
  }
};

exports.deleteKomponenNilai = async (req, res) => {
  try {
    const komp = await KomponenNilai.findByPk(req.params.id);
    if (!komp) return sendResponse(req, res, 404, { sukses: false, pesan: 'Komponen nilai tidak ditemukan.' });

    const jumlahNilai = await Nilai.count({ where: { id_komponen_nilai: komp.id_komponen_nilai } });
    if (jumlahNilai > 0) {
      return sendResponse(
        req,
        res,
        400,
        {
          sukses: false,
          pesan: `Komponen nilai tidak dapat dihapus karena sudah memiliki ${jumlahNilai} nilai siswa. Hapus nilai tersebut terlebih dahulu.`
        }
      );
    }

    await komp.destroy();
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Komponen nilai berhasil dihapus.' });
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message });
  }
};

// ============================================================================
// CRUD /detail-kelas (Admin) — FR-04 (Penugasan Guru Mapel)
// ============================================================================
exports.listDetailKelas = async (req, res) => {
  const whereClause = {};
  if (req.query.kelas) whereClause.id_kelas = Number(req.query.kelas);
  if (req.query.guru) whereClause.id_guru = Number(req.query.guru);
  if (req.query.semester) whereClause.id_semester = Number(req.query.semester);

  const data = await DetailKelas.findAll({
    where: whereClause,
    include: [
      { model: Guru, as: 'guru', include: [{ model: User, as: 'user', attributes: ['nama', 'email'] }] },
      { model: Kelas, as: 'kelas' },
      { model: MataPelajaran, as: 'mataPelajaran' },
      { model: Semester, as: 'semester' }
    ],
    order: [['id_kelas', 'ASC'], ['id_mata_pelajaran', 'ASC']]
  });
  return res.json({ sukses: true, data });
};

exports.createDetailKelas = async (req, res) => {
  try {
    const created = await DetailKelas.create({
      id_guru: Number(req.body.id_guru),
      id_kelas: Number(req.body.id_kelas),
      id_mata_pelajaran: Number(req.body.id_mata_pelajaran),
      id_semester: Number(req.body.id_semester)
    });
    return sendResponse(req, res, 201, { sukses: true, pesan: 'Penugasan guru mata pelajaran berhasil disimpan.', data: created }, `/admin/master?tab=penugasan&kelas=${created.id_kelas}`);
  } catch (err) {
    const klsParam = req.body.id_kelas ? `&kelas=${req.body.id_kelas}` : '';
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, `/admin/master?tab=penugasan${klsParam}`);
  }
};

exports.updateDetailKelas = async (req, res) => {
  try {
    const dk = await DetailKelas.findByPk(req.params.id);
    if (!dk) return sendResponse(req, res, 404, { sukses: false, pesan: 'Penugasan tidak ditemukan.' }, '/admin/master?tab=penugasan');
    await dk.update({
      id_guru: req.body.id_guru !== undefined ? Number(req.body.id_guru) : dk.id_guru,
      id_kelas: req.body.id_kelas !== undefined ? Number(req.body.id_kelas) : dk.id_kelas,
      id_mata_pelajaran: req.body.id_mata_pelajaran !== undefined ? Number(req.body.id_mata_pelajaran) : dk.id_mata_pelajaran,
      id_semester: req.body.id_semester !== undefined ? Number(req.body.id_semester) : dk.id_semester
    });
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Penugasan berhasil diperbarui.', data: dk }, `/admin/master?tab=penugasan&kelas=${dk.id_kelas}`);
  } catch (err) {
    const klsParam = req.body.id_kelas ? `&kelas=${req.body.id_kelas}` : '';
    return sendResponse(req, res, 400, { sukses: false, pesan: err.message }, `/admin/master?tab=penugasan${klsParam}`);
  }
};

exports.deleteDetailKelas = async (req, res) => {
  try {
    const dk = await DetailKelas.findByPk(req.params.id);
    if (!dk) return sendResponse(req, res, 404, { sukses: false, pesan: 'Penugasan tidak ditemukan.' }, '/admin/master?tab=penugasan');
    const idKelasDk = dk.id_kelas;
    await dk.destroy();
    return sendResponse(req, res, 200, { sukses: true, pesan: 'Penugasan berhasil dihapus.' }, `/admin/master?tab=penugasan&kelas=${idKelasDk}`);
  } catch (err) {
    return sendResponse(req, res, 400, { sukses: false, pesan: 'Gagal menghapus penugasan: ' + err.message }, '/admin/master?tab=penugasan');
  }
};