/* E2E test: CRUD Data Master oleh Admin (SIMNILAI v3.0)
 * Database terpisah: simnilai_crud_test
 * Menguji alur normal + pengaman penghapusan data yang masih terkait.
 */
const path = require('path');
const PROJECT = path.join(__dirname, '..');
const TEST_DB = 'simnilai_crud_test';

process.env.DB_NAME = TEST_DB;
require(path.join(PROJECT, 'node_modules/dotenv')).config({ path: path.join(PROJECT, '.env') });
process.env.DB_NAME = TEST_DB;

const { Client } = require(path.join(PROJECT, 'node_modules/pg'));
const bcrypt = require(path.join(PROJECT, 'node_modules/bcryptjs'));

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail: detail === undefined ? '' : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`);
}
function must(cond, msg) {
  if (!cond) throw new Error('Prasyarat gagal: ' + msg);
}
function section(title) {
  console.log(`\n=== ${title} ===`);
}

async function recreateDatabase() {
  const client = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || '',
    database: 'postgres'
  });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${TEST_DB}`);
  await client.end();
}

async function main() {
  await recreateDatabase();

  const models = require(path.join(PROJECT, 'models'));
  const {
    sequelize, User, Guru, Kelas, Siswa, OrangTua,
    MataPelajaran, Semester, KomponenNilai, DetailKelas, Absensi, Nilai
  } = models;
  const { sessionStore } = require(path.join(PROJECT, 'config/session'));

  await sequelize.sync({ force: true });
  await sessionStore.sync();

  // ---------- Seed minimum ----------
  const hash = (s) => bcrypt.hashSync(s, 10);
  const admin = await User.create({
    nama: 'Admin Uji', email: 'admin@uji.local', password: hash('admin123'),
    role: 'admin', status_aktif: 1
  });
  const guruUserA = await User.create({
    nama: 'Guru Wali Uji', email: 'wali@uji.local', password: hash('guru123'),
    role: 'guru', status_aktif: 1
  });
  const guruA = await Guru.create({
    id_users: guruUserA.id_users, nip: '900000001', nuptk: '9000000000000001',
    bidang_keahlian: 'Matematika', status_kepegawaian: 'PNS', no_hp: '081200000001'
  });
  const kelas1 = await Kelas.create({ nama: 'X UJI — 2026/2027', tingkat: 10, id_wali_kelas: guruA.id_guru });
  const mapel1 = await MataPelajaran.create({ kode: 'UJI', nama: 'Mapel Uji', kelompok: 'Umum' });
  const sem1 = await Semester.create({ tahun_ajaran: '2026/2027', semester: 'Ganjil', aktif: 1 });
  const ortu1 = await OrangTua.create({ nama: 'Ortu Uji', email: 'ortu@uji.local', no_hp: '081200000002' });
  const siswa1 = await Siswa.create({
    nis: '999001', nisn: '9990000001', nama: 'Siswa Uji', jenis_kelamin: 'L',
    tanggal_lahir: '2010-01-01', id_kelas: kelas1.id_kelas,
    id_orang_tua: ortu1.id_orang_tua, status: 'aktif'
  });

  // ---------- Server ----------
  const app = require(path.join(PROJECT, 'app'));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const PORT = server.address().port;
  const BASE = `http://127.0.0.1:${PORT}`;

  // ---------- HTTP client ----------
  const jar = new Map();
  function saveCookies(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of list) {
      const pair = line.split(';')[0];
      const i = pair.indexOf('=');
      if (i < 0) continue;
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
      if (!value) jar.delete(name); else jar.set(name, value);
    }
  }
  async function http(urlPath, opts = {}) {
    const { method = 'GET', form, json, accept = 'text/html' } = opts;
    const headers = { accept };
    if (jar.size) headers.cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    } else if (json) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const res = await fetch(BASE + urlPath, { method, headers, body, redirect: 'manual' });
    saveCookies(res);
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, location: res.headers.get('location'), text, data };
  }
  const csrfFrom = (html) => {
    const m = html.match(/name="_csrf"\s+value="([^"]+)"/);
    return m ? m[1] : null;
  };

  try {
    // ================= LOGIN =================
    section('Autentikasi Admin');
    const loginPage = await http('/login');
    check('GET /login', loginPage.status === 200, `status=${loginPage.status}`);
    const loginToken = csrfFrom(loginPage.text);
    check('Token CSRF halaman login tersedia', Boolean(loginToken));

    const badLogin = await http('/login', {
      method: 'POST', form: { email: 'admin@uji.local', password: 'salah', _csrf: loginToken }
    });
    check('Login sandi salah ditolak', badLogin.status === 302 && badLogin.location === '/login', `status=${badLogin.status}`);

    const login = await http('/login', {
      method: 'POST', form: { email: 'admin@uji.local', password: 'admin123', _csrf: loginToken }
    });
    check('Login admin berhasil', login.status === 302 && login.location === '/dashboard', `status=${login.status} loc=${login.location}`);

    // ================= RENDER TAB =================
    section('Render Semua Tab Data Master');
    const tabs = [
      ['guru', 'Data Guru'], ['siswa', 'Data Siswa'], ['kelas', 'Data Kelas'],
      ['mapel', 'Data Mata Pelajaran'], ['semester', 'Data Semester'],
      ['ortu', 'Data Orang Tua'], ['penugasan', 'Penugasan Guru Mapel'], ['users', 'Akun Pengguna']
    ];
    let masterHtml = '';
    for (const [tab, label] of tabs) {
      const r = await http(`/admin/master?tab=${tab}`);
      if (tab === 'guru') masterHtml = r.text;
      check(`GET /admin/master?tab=${tab}`, r.status === 200 && r.text.includes(label), `status=${r.status}`);
    }
    const masterToken = csrfFrom(masterHtml);
    check('Token CSRF halaman data master tersedia', Boolean(masterToken));

    // ================= USERS =================
    section('CRUD Akun Pengguna (users)');
    const emailUser = `tendik.${Date.now()}@uji.local`;
    const createUser = await http('/users', {
      method: 'POST', accept: 'application/json',
      form: { nama: 'Tendik Uji', email: emailUser, password: 'tendik123', role: 'admin', status_aktif: '1' }
    });
    check('CREATE user', createUser.status === 201 && createUser.data?.sukses === true, `status=${createUser.status} ${createUser.data?.pesan || ''}`);
    const userRow = await User.findOne({ where: { email: emailUser } });
    must(userRow, 'user hasil create tidak ditemukan');
    check('CREATE user tersimpan di DB', Boolean(userRow));

    const listUsers = await http('/users', { accept: 'application/json' });
    check('READ daftar user', listUsers.status === 200 && listUsers.data?.data?.some(u => u.email === emailUser));
    check('READ user tidak membocorkan password', listUsers.data?.data?.every(u => u.password === undefined));

    const updUser = await http(`/admin/master/users/update/${userRow.id_users}`, {
      method: 'POST', accept: 'application/json',
      form: { nama: 'Tendik Uji Diubah', email: emailUser, role: 'admin', status_aktif: '1' }
    });
    await userRow.reload();
    check('UPDATE user', updUser.status === 200 && updUser.data?.sukses === true, `status=${updUser.status} ${updUser.data?.pesan || ''}`);
    check('UPDATE user tersimpan di DB', userRow.nama === 'Tendik Uji Diubah');

    const delUser = await http(`/admin/master/users/delete/${userRow.id_users}`, { method: 'POST', accept: 'application/json' });
    check('DELETE user', delUser.status === 200 && delUser.data?.sukses === true, `status=${delUser.status}`);
    check('DELETE user hilang dari DB', (await User.findByPk(userRow.id_users)) === null);

    // ================= GURU =================
    section('CRUD Guru (akun + profil)');
    const emailGuru = `guru.${Date.now()}@uji.local`;
    const createGuru = await http('/users', {
      method: 'POST', accept: 'application/json',
      form: {
        nama: 'Guru Baru Uji', email: emailGuru, password: 'guru123', role: 'guru',
        nip: '900000002', nuptk: '9000000000000002', bidang_keahlian: 'Fisika',
        status_kepegawaian: 'PPPK', tanggal_masuk: '2020-07-01', no_hp: '081200000003'
      }
    });
    check('CREATE guru', createGuru.status === 201 && createGuru.data?.sukses === true, `status=${createGuru.status} ${createGuru.data?.pesan || ''}`);
    const guruUserB = await User.findOne({ where: { email: emailGuru } });
    must(guruUserB, 'akun guru tidak ditemukan');
    const guruB = await Guru.findOne({ where: { id_users: guruUserB.id_users } });
    must(guruB, 'profil guru tidak ditemukan');
    check('CREATE guru membuat profil guru', Boolean(guruB));

    const listGuru = await http('/guru', { accept: 'application/json' });
    check('READ daftar guru', listGuru.status === 200 && listGuru.data?.data?.some(g => g.id_guru === guruB.id_guru));

    const updGuru = await http(`/admin/master/guru/update/${guruB.id_guru}`, {
      method: 'POST', accept: 'application/json',
      form: {
        nama: 'Guru Baru Diubah', email: emailGuru, nip: '900000012', nuptk: '9000000000000012',
        bidang_keahlian: 'Fisika Terapan', status_kepegawaian: 'PNS', tanggal_masuk: '2020-07-01', no_hp: '081200000004'
      }
    });
    await guruB.reload(); await guruUserB.reload();
    check('UPDATE guru (profil + akun)', updGuru.status === 200 && updGuru.data?.sukses === true, `status=${updGuru.status} ${updGuru.data?.pesan || ''}`);
    check('UPDATE guru tersimpan di DB', guruB.nip === '900000012' && guruUserB.nama === 'Guru Baru Diubah');

    const delGuru = await http(`/admin/master/guru/delete/${guruB.id_guru}`, { method: 'POST', accept: 'application/json' });
    check('DELETE guru tanpa keterkaitan', delGuru.status === 200 && delGuru.data?.sukses === true, `status=${delGuru.status} ${delGuru.data?.pesan || ''}`);
    check('DELETE guru menghapus profil guru', (await Guru.findByPk(guruB.id_guru)) === null);
    check('DELETE guru menghapus akun pengguna', (await User.findByPk(guruUserB.id_users)) === null);

    // ================= KELAS =================
    section('CRUD Kelas');
    const namaKelas = 'XI UJI — 2027/2028';
    const createKelas = await http('/kelas', {
      method: 'POST', accept: 'application/json',
      form: { nama: namaKelas, tingkat: '11', id_wali_kelas: String(guruA.id_guru) }
    });
    check('CREATE kelas', createKelas.status === 201 && createKelas.data?.sukses === true, `status=${createKelas.status} ${createKelas.data?.pesan || ''}`);
    const kelas2 = await Kelas.findOne({ where: { nama: namaKelas } });
    must(kelas2, 'kelas hasil create tidak ditemukan');
    check('CREATE kelas tersimpan di DB', Boolean(kelas2));

    const updKelas = await http(`/admin/master/kelas/update/${kelas2.id_kelas}`, {
      method: 'POST', accept: 'application/json',
      form: { nama: namaKelas + ' (Revisi)', tingkat: '12', id_wali_kelas: '' }
    });
    await kelas2.reload();
    check('UPDATE kelas', updKelas.status === 200 && updKelas.data?.sukses === true, `status=${updKelas.status} ${updKelas.data?.pesan || ''}`);
    check('UPDATE kelas tersimpan di DB', kelas2.tingkat === 12 && kelas2.id_wali_kelas === null);

    const delKelas = await http(`/admin/master/kelas/delete/${kelas2.id_kelas}`, { method: 'POST', accept: 'application/json' });
    check('DELETE kelas tanpa siswa', delKelas.status === 200 && delKelas.data?.sukses === true, `status=${delKelas.status}`);
    check('DELETE kelas hilang dari DB', (await Kelas.findByPk(kelas2.id_kelas)) === null);

    // ================= SISWA =================
    section('CRUD Siswa');
    const nisBaru = `999${Date.now().toString().slice(-5)}`;
    const createSiswa = await http('/siswa', {
      method: 'POST', accept: 'application/json',
      form: {
        nis: nisBaru, nisn: '', nama: 'Siswa Baru Uji', jenis_kelamin: 'P',
        tanggal_lahir: '2010-05-05', id_kelas: String(kelas1.id_kelas),
        id_orang_tua: String(ortu1.id_orang_tua), status: 'aktif'
      }
    });
    check('CREATE siswa', createSiswa.status === 201 && createSiswa.data?.sukses === true, `status=${createSiswa.status} ${createSiswa.data?.pesan || ''}`);
    const siswa2 = await Siswa.findOne({ where: { nis: nisBaru } });
    must(siswa2, 'siswa hasil create tidak ditemukan');
    check('CREATE siswa tersimpan di DB', Boolean(siswa2));

    const updSiswa = await http(`/admin/master/siswa/update/${siswa2.id_siswa}`, {
      method: 'POST', accept: 'application/json',
      form: {
        nis: nisBaru, nisn: '9990009999', nama: 'Siswa Baru Diubah', jenis_kelamin: 'P',
        tanggal_lahir: '2010-05-06', id_kelas: String(kelas1.id_kelas),
        id_orang_tua: String(ortu1.id_orang_tua), status: 'lulus'
      }
    });
    await siswa2.reload();
    check('UPDATE siswa', updSiswa.status === 200 && updSiswa.data?.sukses === true, `status=${updSiswa.status} ${updSiswa.data?.pesan || ''}`);
    check('UPDATE siswa tersimpan di DB', siswa2.nama === 'Siswa Baru Diubah' && siswa2.status === 'lulus');

    const delSiswa = await http(`/admin/master/siswa/delete/${siswa2.id_siswa}`, { method: 'POST', accept: 'application/json' });
    check('DELETE siswa tanpa riwayat', delSiswa.status === 200 && delSiswa.data?.sukses === true, `status=${delSiswa.status}`);
    check('DELETE siswa hilang dari DB', (await Siswa.findByPk(siswa2.id_siswa)) === null);

    // ================= ORANG TUA =================
    section('CRUD Orang Tua');
    const createOrtu = await http('/admin/master/orang-tua', {
      method: 'POST', accept: 'application/json',
      form: { nama: 'Ortu Baru Uji', email: 'ortu.baru@uji.local', no_hp: '081299999999' }
    });
    check('CREATE orang tua', createOrtu.status === 201 && createOrtu.data?.sukses === true, `status=${createOrtu.status} ${createOrtu.data?.pesan || ''}`);
    const ortu2 = await OrangTua.findOne({ where: { email: 'ortu.baru@uji.local' } });
    must(ortu2, 'orang tua hasil create tidak ditemukan');
    check('CREATE orang tua tersimpan di DB', Boolean(ortu2));

    const updOrtu = await http(`/admin/master/orang-tua/update/${ortu2.id_orang_tua}`, {
      method: 'POST', accept: 'application/json',
      form: { nama: 'Ortu Baru Diubah', email: 'ortu.baru2@uji.local', no_hp: '081288888888' }
    });
    await ortu2.reload();
    check('UPDATE orang tua', updOrtu.status === 200 && updOrtu.data?.sukses === true, `status=${updOrtu.status} ${updOrtu.data?.pesan || ''}`);
    check('UPDATE orang tua tersimpan di DB', ortu2.nama === 'Ortu Baru Diubah' && ortu2.email === 'ortu.baru2@uji.local');

    const delOrtu = await http(`/admin/master/orang-tua/delete/${ortu2.id_orang_tua}`, { method: 'POST', accept: 'application/json' });
    check('DELETE orang tua', delOrtu.status === 200 && delOrtu.data?.sukses === true, `status=${delOrtu.status}`);
    check('DELETE orang tua hilang dari DB', (await OrangTua.findByPk(ortu2.id_orang_tua)) === null);

    // ================= MAPEL (form HTML + CSRF) =================
    section('CRUD Mata Pelajaran (form HTML + CSRF)');
    const kodeMapel = `T${Date.now().toString().slice(-4)}`;
    const createMapelHtml = await http('/mata-pelajaran', {
      method: 'POST', form: { kode: kodeMapel, nama: 'Mapel HTML Uji', kelompok: 'MIPA', _csrf: masterToken }
    });
    check('CREATE mapel via form HTML', createMapelHtml.status === 302 && createMapelHtml.location === '/admin/master?tab=mapel', `status=${createMapelHtml.status} loc=${createMapelHtml.location}`);
    const mapel2 = await MataPelajaran.findOne({ where: { kode: kodeMapel } });
    must(mapel2, 'mapel hasil create tidak ditemukan');
    check('CREATE mapel tersimpan di DB', Boolean(mapel2));
    const afterCreatePage = await http('/admin/master?tab=mapel');
    check('Pesan sukses tampil setelah redirect', afterCreatePage.status === 200 && /berhasil ditambahkan/i.test(afterCreatePage.text));

    const updMapel = await http(`/admin/master/mapel/update/${mapel2.id_mata_pelajaran}`, {
      method: 'POST', accept: 'application/json',
      form: { kode: kodeMapel, nama: 'Mapel HTML Diubah', kelompok: 'IPS' }
    });
    await mapel2.reload();
    check('UPDATE mapel', updMapel.status === 200 && updMapel.data?.sukses === true, `status=${updMapel.status} ${updMapel.data?.pesan || ''}`);
    check('UPDATE mapel tersimpan di DB', mapel2.nama === 'Mapel HTML Diubah' && mapel2.kelompok === 'IPS');

    const delMapel = await http(`/admin/master/mapel/delete/${mapel2.id_mata_pelajaran}`, { method: 'POST', accept: 'application/json' });
    check('DELETE mapel tanpa keterkaitan', delMapel.status === 200 && delMapel.data?.sukses === true, `status=${delMapel.status}`);
    check('DELETE mapel hilang dari DB', (await MataPelajaran.findByPk(mapel2.id_mata_pelajaran)) === null);

    // ================= SEMESTER =================
    section('CRUD Semester');
    const createSem = await http('/semester', {
      method: 'POST', accept: 'application/json',
      form: { tahun_ajaran: '2027/2028', semester: 'Ganjil', mulai: '2027-07-01', selesai: '2027-12-31', aktif: '0' }
    });
    check('CREATE semester', createSem.status === 201 && createSem.data?.sukses === true, `status=${createSem.status} ${createSem.data?.pesan || ''}`);
    const sem2 = await Semester.findOne({ where: { tahun_ajaran: '2027/2028' } });
    must(sem2, 'semester hasil create tidak ditemukan');
    check('CREATE semester tersimpan di DB', Boolean(sem2));

    const updSem = await http(`/admin/master/semester/update/${sem2.id_semester}`, {
      method: 'POST', accept: 'application/json',
      form: { tahun_ajaran: '2027/2028', semester: 'Genap', mulai: '2028-01-01', selesai: '2028-06-30', aktif: '1' }
    });
    await sem2.reload(); await sem1.reload();
    check('UPDATE semester', updSem.status === 200 && updSem.data?.sukses === true, `status=${updSem.status} ${updSem.data?.pesan || ''}`);
    check('UPDATE semester tersimpan di DB', sem2.semester === 'Genap' && Number(sem2.aktif) === 1);
    check('Hanya satu semester aktif', Number(sem1.aktif) === 0);

    // kembalikan semester 1 sebagai aktif sebelum menghapus semester 2
    await http(`/admin/master/semester/update/${sem1.id_semester}`, {
      method: 'POST', accept: 'application/json',
      form: { tahun_ajaran: sem1.tahun_ajaran, semester: sem1.semester, aktif: '1' }
    });
    const delSem = await http(`/admin/master/semester/delete/${sem2.id_semester}`, { method: 'POST', accept: 'application/json' });
    check('DELETE semester tanpa keterkaitan', delSem.status === 200 && delSem.data?.sukses === true, `status=${delSem.status}`);
    check('DELETE semester hilang dari DB', (await Semester.findByPk(sem2.id_semester)) === null);

    // ================= PENUGASAN =================
    section('CRUD Penugasan Guru Mapel (detail_kelas)');
    const createDk = await http('/detail-kelas', {
      method: 'POST', accept: 'application/json',
      form: {
        id_guru: String(guruA.id_guru), id_kelas: String(kelas1.id_kelas),
        id_mata_pelajaran: String(mapel1.id_mata_pelajaran), id_semester: String(sem1.id_semester)
      }
    });
    check('CREATE penugasan', createDk.status === 201 && createDk.data?.sukses === true, `status=${createDk.status} ${createDk.data?.pesan || ''}`);
    const dk1 = await DetailKelas.findOne({ where: { id_guru: guruA.id_guru, id_kelas: kelas1.id_kelas, id_mata_pelajaran: mapel1.id_mata_pelajaran } });
    must(dk1, 'penugasan hasil create tidak ditemukan');
    check('CREATE penugasan tersimpan di DB', Boolean(dk1));

    const updDk = await http(`/admin/master/penugasan/update/${dk1.id_detail_kelas}`, {
      method: 'POST', accept: 'application/json',
      form: {
        id_guru: String(guruA.id_guru), id_kelas: String(kelas1.id_kelas),
        id_mata_pelajaran: String(mapel1.id_mata_pelajaran), id_semester: String(sem1.id_semester)
      }
    });
    check('UPDATE penugasan', updDk.status === 200 && updDk.data?.sukses === true, `status=${updDk.status} ${updDk.data?.pesan || ''}`);

    const delDk = await http(`/admin/master/penugasan/delete/${dk1.id_detail_kelas}`, { method: 'POST', accept: 'application/json' });
    check('DELETE penugasan', delDk.status === 200 && delDk.data?.sukses === true, `status=${delDk.status}`);
    check('DELETE penugasan hilang dari DB', (await DetailKelas.findByPk(dk1.id_detail_kelas)) === null);

    // ================= KOMPONEN =================
    section('CRUD Komponen Nilai');
    const createKomp = await http('/komponen-nilai', {
      method: 'POST', accept: 'application/json',
      form: { id_mata_pelajaran: String(mapel1.id_mata_pelajaran), id_semester: String(sem1.id_semester), nama: 'UTS Uji', bobot: '40' }
    });
    check('CREATE komponen nilai', createKomp.status === 201 && createKomp.data?.sukses === true, `status=${createKomp.status} ${createKomp.data?.pesan || ''}`);
    const komp1 = await KomponenNilai.findOne({ where: { nama: 'UTS Uji', id_mata_pelajaran: mapel1.id_mata_pelajaran } });
    must(komp1, 'komponen hasil create tidak ditemukan');
    check('CREATE komponen nilai tersimpan di DB', Boolean(komp1));

    const delKomp = await http(`/komponen-nilai/${komp1.id_komponen_nilai}`, { method: 'DELETE', accept: 'application/json' });
    check('DELETE komponen tanpa nilai', delKomp.status === 200 && delKomp.data?.sukses === true, `status=${delKomp.status}`);
    check('DELETE komponen hilang dari DB', (await KomponenNilai.findByPk(komp1.id_komponen_nilai)) === null);

    // ================= PENGAMAN PENGHAPUSAN =================
    section('Pengaman Penghapusan Data Master');

    // Kelas yang masih punya siswa
    const delKelasTerpakai = await http(`/admin/master/kelas/delete/${kelas1.id_kelas}`, { method: 'POST', accept: 'application/json' });
    check('Tolak hapus kelas yang masih punya siswa', delKelasTerpakai.status === 400 && delKelasTerpakai.data?.sukses === false, `status=${delKelasTerpakai.status} pesan=${(delKelasTerpakai.data?.pesan || '').slice(0, 80)}`);
    check('Siswa tidak ikut terhapus saat hapus kelas ditolak', (await Siswa.findByPk(siswa1.id_siswa)) !== null);

    // Guru yang masih menjadi wali kelas
    const delGuruTerpakai = await http(`/admin/master/guru/delete/${guruA.id_guru}`, { method: 'POST', accept: 'application/json' });
    check('Tolak hapus guru yang masih jadi wali kelas', delGuruTerpakai.status === 400 && delGuruTerpakai.data?.sukses === false, `status=${delGuruTerpakai.status} pesan=${(delGuruTerpakai.data?.pesan || '').slice(0, 80)}`);
    check('Guru tidak ikut terhapus saat ditolak', (await Guru.findByPk(guruA.id_guru)) !== null);

    // Akun guru tidak boleh dihapus dari tab Akun Pengguna
    const delAkunGuru = await http(`/admin/master/users/delete/${guruUserA.id_users}`, { method: 'POST', accept: 'application/json' });
    check('Tolak hapus akun guru dari tab Akun Pengguna', delAkunGuru.status === 400 && delAkunGuru.data?.sukses === false, `status=${delAkunGuru.status} pesan=${(delAkunGuru.data?.pesan || '').slice(0, 80)}`);
    check('Akun guru tetap ada saat ditolak', (await User.findByPk(guruUserA.id_users)) !== null);

    // Mapel yang masih punya komponen
    const komp2 = await KomponenNilai.create({ id_mata_pelajaran: mapel1.id_mata_pelajaran, id_semester: sem1.id_semester, nama: 'Komp Guard', bobot: 10 });
    const delMapelTerpakai = await http(`/admin/master/mapel/delete/${mapel1.id_mata_pelajaran}`, { method: 'POST', accept: 'application/json' });
    check('Tolak hapus mapel yang masih punya komponen', delMapelTerpakai.status === 400 && delMapelTerpakai.data?.sukses === false, `status=${delMapelTerpakai.status} pesan=${(delMapelTerpakai.data?.pesan || '').slice(0, 80)}`);
    check('Mapel tetap ada saat ditolak', (await MataPelajaran.findByPk(mapel1.id_mata_pelajaran)) !== null);
    await komp2.destroy();
    const delMapelSetelahBersih = await http(`/admin/master/mapel/delete/${mapel1.id_mata_pelajaran}`, { method: 'POST', accept: 'application/json' });
    check('Mapel bisa dihapus setelah komponen dibersihkan', delMapelSetelahBersih.status === 200, `status=${delMapelSetelahBersih.status}`);

    // Semester yang masih punya komponen
    const mapel3 = await MataPelajaran.create({ kode: 'GRD', nama: 'Mapel Guard', kelompok: 'Umum' });
    const sem3 = await Semester.create({ tahun_ajaran: '2028/2029', semester: 'Ganjil', aktif: 0 });
    const komp3 = await KomponenNilai.create({ id_mata_pelajaran: mapel3.id_mata_pelajaran, id_semester: sem3.id_semester, nama: 'Komp Sem', bobot: 10 });
    const delSemTerpakai = await http(`/admin/master/semester/delete/${sem3.id_semester}`, { method: 'POST', accept: 'application/json' });
    check('Tolak hapus semester yang masih punya komponen', delSemTerpakai.status === 400 && delSemTerpakai.data?.sukses === false, `status=${delSemTerpakai.status} pesan=${(delSemTerpakai.data?.pesan || '').slice(0, 80)}`);
    check('Semester tetap ada saat ditolak', (await Semester.findByPk(sem3.id_semester)) !== null);
    await komp3.destroy();
    const delSemSetelahBersih = await http(`/admin/master/semester/delete/${sem3.id_semester}`, { method: 'POST', accept: 'application/json' });
    check('Semester bisa dihapus setelah komponen dibersihkan', delSemSetelahBersih.status === 200, `status=${delSemSetelahBersih.status}`);
    await mapel3.destroy();

    // Siswa yang sudah punya absensi
    const abs1 = await Absensi.create({
      id_siswa: siswa1.id_siswa, id_kelas: kelas1.id_kelas, id_wali_kelas: guruA.id_guru,
      tanggal: '2026-07-20', status: 'hadir', keterangan: null
    });
    const delSiswaTerpakai = await http(`/admin/master/siswa/delete/${siswa1.id_siswa}`, { method: 'POST', accept: 'application/json' });
    check('Tolak hapus siswa yang punya absensi', delSiswaTerpakai.status === 400 && delSiswaTerpakai.data?.sukses === false, `status=${delSiswaTerpakai.status} pesan=${(delSiswaTerpakai.data?.pesan || '').slice(0, 80)}`);
    check('Siswa tetap ada saat ditolak', (await Siswa.findByPk(siswa1.id_siswa)) !== null);
    await abs1.destroy();
    const delSiswaSetelahBersih = await http(`/admin/master/siswa/delete/${siswa1.id_siswa}`, { method: 'POST', accept: 'application/json' });
    check('Siswa bisa dihapus setelah riwayat dibersihkan', delSiswaSetelahBersih.status === 200, `status=${delSiswaSetelahBersih.status}`);

    // Komponen yang sudah punya nilai
    const mapel4 = await MataPelajaran.create({ kode: 'NIL', nama: 'Mapel Nilai', kelompok: 'Umum' });
    const sem4 = await Semester.create({ tahun_ajaran: '2029/2030', semester: 'Ganjil', aktif: 0 });
    const siswaN = await Siswa.create({
      nis: '999777', nama: 'Siswa Nilai', jenis_kelamin: 'P', tanggal_lahir: '2010-09-09',
      id_kelas: kelas1.id_kelas, id_orang_tua: ortu1.id_orang_tua, status: 'aktif'
    });
    const komp4 = await KomponenNilai.create({ id_mata_pelajaran: mapel4.id_mata_pelajaran, id_semester: sem4.id_semester, nama: 'Komp Nilai', bobot: 50 });
    const nilai1 = await Nilai.create({ id_siswa: siswaN.id_siswa, id_komponen_nilai: komp4.id_komponen_nilai, nilai: 85, id_guru: guruA.id_guru });
    const delKompTerpakai = await http(`/komponen-nilai/${komp4.id_komponen_nilai}`, { method: 'DELETE', accept: 'application/json' });
    check('Tolak hapus komponen yang sudah punya nilai', delKompTerpakai.status === 400 && delKompTerpakai.data?.sukses === false, `status=${delKompTerpakai.status} pesan=${(delKompTerpakai.data?.pesan || '').slice(0, 80)}`);
    check('Komponen tetap ada saat ditolak', (await KomponenNilai.findByPk(komp4.id_komponen_nilai)) !== null);
    await nilai1.destroy();
    const delKompSetelahBersih = await http(`/komponen-nilai/${komp4.id_komponen_nilai}`, { method: 'DELETE', accept: 'application/json' });
    check('Komponen bisa dihapus setelah nilai dibersihkan', delKompSetelahBersih.status === 200, `status=${delKompSetelahBersih.status}`);
    await komp4.destroy().catch(() => {});
    await sem4.destroy();
    await mapel4.destroy();

    // ================= VALIDASI & OTORISASI =================
    section('Validasi Input & Otorisasi');
    const dupEmail = await http('/users', {
      method: 'POST', accept: 'application/json',
      form: { nama: 'Duplikat', email: 'admin@uji.local', password: 'x', role: 'admin', status_aktif: '1' }
    });
    check('Email duplikat ditolak dengan pesan', dupEmail.status === 400 && dupEmail.data?.sukses === false, `status=${dupEmail.status} pesan=${(dupEmail.data?.pesan || '').slice(0, 80)}`);

    const missingFields = await http('/siswa', { method: 'POST', accept: 'application/json', form: { nama: 'Tanpa NIS' } });
    check('Field wajib kosong ditolak dengan pesan', missingFields.status === 400 && missingFields.data?.sukses === false, `status=${missingFields.status} pesan=${(missingFields.data?.pesan || '').slice(0, 80)}`);

    jar.clear();
    const guruLoginPage = await http('/login');
    const guruToken = csrfFrom(guruLoginPage.text);
    await http('/login', { method: 'POST', form: { email: 'wali@uji.local', password: 'guru123', _csrf: guruToken } });
    const guruAccess = await http('/admin/master?tab=guru');
    check('Guru tidak boleh membuka /admin/master (403)', guruAccess.status === 403, `status=${guruAccess.status}`);
    const guruCreateUser = await http('/users', {
      method: 'POST', accept: 'application/json',
      form: { nama: 'X', email: 'x@uji.local', password: 'x', role: 'admin' }
    });
    check('Guru tidak boleh membuat akun (403)', guruCreateUser.status === 403, `status=${guruCreateUser.status}`);

    // ================= RINGKASAN =================
    const failed = results.filter(r => !r.ok);
    console.log('\n================ RINGKASAN ================');
    console.log(`Total pemeriksaan : ${results.length}`);
    console.log(`Lulus             : ${results.length - failed.length}`);
    console.log(`Gagal             : ${failed.length}`);
    if (failed.length) {
      console.log('\nYang gagal:');
      for (const f of failed) console.log(`- ${f.name}${f.detail ? ' | ' + f.detail : ''}`);
    }
    process.exitCode = failed.length ? 1 : 0;
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await sequelize.close();

    // Bersihkan database uji (set KEEP_TEST_DB=1 untuk mempertahankannya)
    if (!process.env.KEEP_TEST_DB) {
      try {
        const drop = new Client({
          host: process.env.DB_HOST || 'localhost',
          port: Number(process.env.DB_PORT) || 5432,
          user: process.env.DB_USER || 'postgres',
          password: process.env.DB_PASS || '',
          database: 'postgres'
        });
        await drop.connect();
        await drop.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
        await drop.end();
      } catch (err) {
        console.warn('Peringatan: gagal menghapus database uji:', err.message);
      }
    }
  }
}

main().catch((err) => {
  console.error('\nFATAL:', err);
  process.exit(2);
});
