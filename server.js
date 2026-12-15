require('dotenv').config();
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const GITHUB_OWNER = process.env.GITHUB_OWNER || 'kotaryarambaori-ship-it';
const GITHUB_REPO = process.env.GITHUB_REPO || 'Criple';
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || 'main';
const hasGitHubStorage = Boolean(GITHUB_TOKEN);
const hasDatabase = Boolean(process.env.DATABASE_URL);
const pool = hasDatabase ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false }
}) : null;

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

async function initializeDatabase() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS booking_enquiries (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      pickup TEXT NOT NULL,
      destination TEXT NOT NULL,
      preferred_date DATE,
      goods TEXT,
      message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS gallery_photos (
      id BIGSERIAL PRIMARY KEY,
      url TEXT NOT NULL,
      public_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

function requireAdmin(req, res, next) {
  const supplied = req.get('x-admin-key') || '';
  if (!ADMIN_KEY) return res.status(503).json({ error: 'Admin is not configured. Set ADMIN_KEY on the hosting service.' });
  const a = Buffer.from(supplied);
  const b = Buffer.from(ADMIN_KEY);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Incorrect admin key.' });
  }
  next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 8 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith('image/')) return cb(new Error('Only image files are allowed.'));
    cb(null, true);
  }
});

function safeImageExtension(file) {
  const byMime = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
  return byMime[file.mimetype] || 'jpg';
}

async function saveImageToGitHub(file) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const random = crypto.randomBytes(4).toString('hex');
  const filename = `truck-${stamp}-${random}.${safeImageExtension(file)}`;
  const repoPath = `public/uploads/${filename}`;
  const apiUrl = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${repoPath}`;
  const response = await fetch(apiUrl, {
    method: 'PUT',
    headers: {
      'Authorization': `Bearer ${GITHUB_TOKEN}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      message: `Add truck gallery photo ${filename}`,
      content: file.buffer.toString('base64'),
      branch: GITHUB_BRANCH
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('GitHub photo save failed:', response.status, data.message || '');
    throw new Error(response.status === 401 || response.status === 403
      ? 'GitHub token is invalid or does not have Contents write permission.'
      : response.status === 404
        ? 'GitHub repository or branch was not found. Check GITHUB_OWNER, GITHUB_REPO and GITHUB_BRANCH.'
        : 'GitHub could not save this photo. Please try again.');
  }
  return {
    path: repoPath,
    url: `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_BRANCH}/${repoPath}`
  };
}

app.get('/api/health', async (_req, res) => {
  let database = 'not_configured';
  if (pool) {
    try { await pool.query('SELECT 1'); database = 'connected'; }
    catch (_e) { database = 'error'; }
  }
  res.json({ ok: true, service: 'Sailesh Truck Owner Website API', database, photoStorage: hasGitHubStorage ? 'github' : 'not_configured', adminConfigured: Boolean(ADMIN_KEY) });
});

app.post('/api/bookings', async (req, res) => {
  const { name, phone, pickup, destination, date, goods, message } = req.body || {};
  if (![name, phone, pickup, destination].every(v => typeof v === 'string' && v.trim())) {
    return res.status(400).json({ error: 'Name, phone, pickup and destination are required.' });
  }
  if (!pool) return res.status(503).json({ error: 'Database is not configured yet. Set DATABASE_URL to enable online booking storage.' });
  try {
    const result = await pool.query(
      'INSERT INTO booking_enquiries (name, phone, pickup, destination, preferred_date, goods, message) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [name.trim(), phone.trim(), pickup.trim(), destination.trim(), date || null, goods || null, message || null]
    );
    res.status(201).json({ ok: true, id: result.rows[0].id });
  } catch (error) {
    console.error('Booking save failed:', error.message);
    res.status(500).json({ error: 'Could not save booking enquiry.' });
  }
});

app.get('/api/photos', async (_req, res) => {
  try {
    // The public gallery is read directly from the repository, not from the database.
    // This makes uploaded photos visible to every visitor opening the website link.
    const apiUrl = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/public/uploads?ref=${encodeURIComponent(GITHUB_BRANCH)}`;
    const headers = {
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (GITHUB_TOKEN) headers.Authorization = `Bearer ${GITHUB_TOKEN}`;
    const response = await fetch(apiUrl, { headers });
    if (response.status === 404) return res.set('Cache-Control', 'no-store').json({ photos: [] });
    if (!response.ok) {
      console.error('GitHub gallery read failed:', response.status);
      // If GitHub listing is unavailable, use the old database gallery as a fallback.
      if (pool) {
        const fallback = await pool.query('SELECT id, url, created_at FROM gallery_photos ORDER BY created_at DESC LIMIT 100');
        return res.set('Cache-Control', 'no-store').json({ photos: fallback.rows });
      }
      return res.status(502).json({ error: 'Could not load online gallery photos.' });
    }
    const files = await response.json();
    const photos = Array.isArray(files)
      ? files.filter(file => file.type === 'file' && /\\.(jpe?g|png|webp|gif|avif)$/i.test(file.name))
          .sort((a, b) => b.name.localeCompare(a.name))
          .map(file => ({ id: file.sha, url: file.download_url || `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_BRANCH}/public/uploads/${encodeURIComponent(file.name)}` }))
      : [];
    res.set('Cache-Control', 'no-store').json({ photos });
  } catch (error) {
    console.error('Gallery read failed:', error.message);
    res.status(500).json({ error: 'Could not load gallery.' });
  }
});

app.post('/api/admin/photos', requireAdmin, upload.array('photos', 8), async (req, res) => {
  if (!hasGitHubStorage) return res.status(503).json({ error: 'Photo storage is not configured. Add GITHUB_TOKEN with Contents write permission.' });
  if (!req.files || !req.files.length) return res.status(400).json({ error: 'Choose at least one image.' });
  try {
    const uploaded = [];
    for (const file of req.files) {
      const savedToGitHub = await saveImageToGitHub(file);
      // GitHub is the permanent source of truth for gallery photos. A database
      // insert is optional and must never prevent a photo from being published.
      if (pool) {
        try {
          await pool.query(
            'INSERT INTO gallery_photos (url, public_id) VALUES ($1,$2)',
            [savedToGitHub.url, savedToGitHub.path]
          );
        } catch (dbError) {
          console.warn('Optional gallery database index was not updated:', dbError.message);
        }
      }
      uploaded.push({ url: savedToGitHub.url });
    }
    res.status(201).json({ ok: true, uploaded: uploaded.length, photos: uploaded });
  } catch (error) {
    console.error('Photo upload failed:', error.message);
    res.status(500).json({ error: error.message || 'Photo upload failed. Please try again.' });
  }
});

app.get('/api/admin/bookings', requireAdmin, async (_req, res) => {
  if (!pool) return res.status(503).json({ error: 'Database is not configured.' });
  try {
    const result = await pool.query('SELECT id, name, phone, pickup, destination, preferred_date, goods, message, created_at FROM booking_enquiries ORDER BY created_at DESC LIMIT 200');
    res.json({ bookings: result.rows });
  } catch (error) {
    console.error('Booking list failed:', error.message);
    res.status(500).json({ error: 'Could not load bookings.' });
  }
});

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Each photo must be 8 MB or smaller.' : error.message });
  res.status(400).json({ error: error.message || 'Invalid request.' });
});

initializeDatabase().then(() => {
  app.listen(PORT, () => console.log(`Sailesh Truck Owner website listening on ${PORT}`));
}).catch(error => {
  console.error('Database initialization failed:', error);
  process.exit(1);
});
