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
const UPI_ID = process.env.UPI_ID || '';
const UPI_NAME = process.env.UPI_NAME || 'Sailesh Kumar';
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

    ALTER TABLE booking_enquiries ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Pending';
    ALTER TABLE booking_enquiries ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'Unpaid';
    ALTER TABLE booking_enquiries ADD COLUMN IF NOT EXISTS quoted_amount NUMERIC(12,2);
    ALTER TABLE booking_enquiries ADD COLUMN IF NOT EXISTS tracking_note TEXT;
    CREATE TABLE IF NOT EXISTS customer_support_requests (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      category TEXT NOT NULL,
      booking_id TEXT,
      message TEXT NOT NULL,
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



app.post('/api/support', async (req, res) => {
  const { name, phone, category, booking_id, message } = req.body || {};
  if (![name, phone, category, message].every(v => typeof v === 'string' && v.trim())) {
    return res.status(400).json({ error: 'Name, phone, category and message are required.' });
  }
  if (name.trim().length > 100 || phone.trim().length > 18 || category.trim().length > 80 || String(booking_id || '').length > 40 || message.trim().length < 5 || message.trim().length > 2000) {
    return res.status(400).json({ error: 'Please check the support form details and try again.' });
  }
  if (!pool) return res.status(503).json({ error: 'Customer support storage is not configured. Set DATABASE_URL.' });
  try {
    const result = await pool.query(
      'INSERT INTO customer_support_requests (name, phone, category, booking_id, message) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [name.trim(), phone.trim(), category.trim(), String(booking_id || '').trim() || null, message.trim()]
    );
    res.status(201).json({ ok: true, id: result.rows[0].id });
  } catch (error) {
    console.error('Support request save failed:', error.message);
    res.status(500).json({ error: 'Could not save support request.' });
  }
});

app.get('/api/admin/support', requireAdmin, async (_req, res) => {
  if (!pool) return res.status(503).json({ error: 'Database is not configured.' });
  try {
    const result = await pool.query('SELECT id,name,phone,category,booking_id,message,created_at FROM customer_support_requests ORDER BY created_at DESC LIMIT 200');
    res.json({ requests: result.rows });
  } catch (error) {
    console.error('Support request list failed:', error.message);
    res.status(500).json({ error: 'Could not load support requests.' });
  }
});

app.get('/api/track/:id', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'Booking tracking is not available: database is not configured.' });
  const phone = String(req.query.phone || '').replace(/\D/g, '');
  if (!/^\d+$/.test(String(req.params.id)) || phone.length < 10) return res.status(400).json({ error: 'Valid Booking ID और registered mobile number डालें।' });
  try {
    const result = await pool.query('SELECT id, phone, pickup, destination, status, payment_status, quoted_amount, tracking_note FROM booking_enquiries WHERE id=$1', [req.params.id]);
    const booking = result.rows[0];
    if (!booking || String(booking.phone).replace(/\D/g, '') !== phone) return res.status(404).json({ error: 'इस ID और मोबाइल नंबर से booking नहीं मिली।' });
    let paymentUrl = null;
    if (UPI_ID && booking.quoted_amount && Number(booking.quoted_amount) > 0) {
      const params = new URLSearchParams({ pa: UPI_ID, pn: UPI_NAME, am: String(booking.quoted_amount), cu: 'INR', tn: 'Booking '+booking.id });
      paymentUrl = 'upi://pay?' + params.toString();
    }
    res.set('Cache-Control','no-store').json({ booking, paymentUrl });
  } catch (error) { console.error('Tracking lookup failed:', error.message); res.status(500).json({ error: 'Tracking lookup failed.' }); }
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
          .map(file => ({ id: file.sha, path: file.path || `public/uploads/${file.name}`, url: file.download_url || `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_BRANCH}/public/uploads/${encodeURIComponent(file.name)}` }))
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


// Save the owner's chosen permanent homepage photo as a small JSON file in GitHub.
app.post('/api/admin/featured-photo', requireAdmin, async (req, res) => {
  if (!hasGitHubStorage) return res.status(503).json({ error: 'Photo storage is not configured. Add GITHUB_TOKEN with Contents write permission.' });
  const photoPath = String((req.body || {}).path || '');
  if (!/^public\/uploads\/[A-Za-z0-9._-]+\.(jpe?g|png|webp|gif|avif)$/i.test(photoPath)) {
    return res.status(400).json({ error: 'Please select a valid uploaded gallery photo.' });
  }
  const photoUrl = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_BRANCH}/${photoPath.split('/').map(encodeURIComponent).join('/')}`;
  const configPath = 'public/featured-photo.json';
  const apiUrl = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${configPath}`;
  const headers = { 'Authorization': `Bearer ${GITHUB_TOKEN}`, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' };
  try {
    let existingSha;
    const current = await fetch(apiUrl + '?ref=' + encodeURIComponent(GITHUB_BRANCH), { headers });
    if (current.ok) { const currentData = await current.json(); existingSha = currentData.sha; }
    else if (current.status !== 404) throw new Error('Could not read current homepage photo setting from GitHub.');
    const content = Buffer.from(JSON.stringify({ url: photoUrl, path: photoPath, updatedAt: new Date().toISOString() }, null, 2)).toString('base64');
    const body = { message: 'Set permanent homepage featured photo', content, branch: GITHUB_BRANCH };
    if (existingSha) body.sha = existingSha;
    const saved = await fetch(apiUrl, { method: 'PUT', headers, body: JSON.stringify(body) });
    const savedData = await saved.json().catch(() => ({}));
    if (!saved.ok) throw new Error(savedData.message || 'GitHub could not save the homepage photo setting.');
    res.json({ ok: true, url: photoUrl, path: photoPath });
  } catch (error) {
    console.error('Homepage photo setting failed:', error.message);
    res.status(502).json({ error: error.message || 'Could not set homepage photo.' });
  }
});

app.get('/api/admin/bookings', requireAdmin, async (_req, res) => {
  if (!pool) return res.status(503).json({ error: 'Database is not configured.' });
  try {
    const result = await pool.query('SELECT id, name, phone, pickup, destination, preferred_date, goods, message, status, payment_status, quoted_amount, tracking_note, created_at FROM booking_enquiries ORDER BY created_at DESC LIMIT 200');
    res.json({ bookings: result.rows });
  } catch (error) {
    console.error('Booking list failed:', error.message);
    res.status(500).json({ error: 'Could not load bookings.' });
  }
});


app.patch('/api/admin/bookings/:id', requireAdmin, async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'Database is not configured.' });
  const { status, payment_status, quoted_amount, tracking_note } = req.body || {};
  const allowedStatus = ['Pending','Confirmed','Loading','In Transit','Delivered','Cancelled'];
  const allowedPayment = ['Unpaid','Payment Reported','Paid','Refunded'];
  if (!allowedStatus.includes(status) || !allowedPayment.includes(payment_status)) return res.status(400).json({ error: 'Invalid booking or payment status.' });
  const amount = quoted_amount === '' || quoted_amount === null || quoted_amount === undefined ? null : Number(quoted_amount);
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return res.status(400).json({ error: 'Invalid quotation amount.' });
  try {
    const result = await pool.query('UPDATE booking_enquiries SET status=$1,payment_status=$2,quoted_amount=$3,tracking_note=$4 WHERE id=$5 RETURNING id,status,payment_status,quoted_amount,tracking_note', [status,payment_status,amount,String(tracking_note || '').slice(0,500),req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Booking not found.' });
    res.json({ ok: true, booking: result.rows[0] });
  } catch (error) { console.error('Booking update failed:', error.message); res.status(500).json({ error: 'Could not update booking.' }); }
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
