const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');

fs.mkdirSync(config.uploadDir, { recursive: true });

const TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, config.uploadDir),
  filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + TYPES[file.mimetype]),
});

const upload = multer({
  storage,
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (TYPES[file.mimetype]) return cb(null, true);
    const err = new Error('Only JPG, PNG, WEBP or GIF images are allowed.');
    err.code = 'BAD_FILE_TYPE';
    cb(err);
  },
});

// Wrap multer so file errors become friendly form errors instead of 500s.
function single(field) {
  const mw = upload.single(field);
  return (req, res, next) => mw(req, res, (err) => {
    if (err) {
      req.uploadError = err.code === 'LIMIT_FILE_SIZE' ? 'Image must be 3 MB or smaller.' : (err.message || 'Upload failed.');
      // Re-parse fields is not possible after a failed multipart parse; body may be partial.
      req.body = req.body || {};
    }
    next();
  });
}

// Verify magic bytes so a renamed non-image can't be stored.
function isRealImage(filePath) {
  const buf = Buffer.alloc(12);
  const fd = fs.openSync(filePath, 'r');
  fs.readSync(fd, buf, 0, 12, 0);
  fs.closeSync(fd);
  const hex = buf.toString('hex');
  return hex.startsWith('ffd8ff') || hex.startsWith('89504e47') || hex.startsWith('47494638') ||
    (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP');
}

function acceptedPath(req) {
  if (!req.file) return null;
  if (!isRealImage(req.file.path)) {
    fs.unlink(req.file.path, () => {});
    req.uploadError = 'That file is not a valid image.';
    return null;
  }
  return '/uploads/' + path.basename(req.file.path);
}

function removeUpload(publicPath) {
  if (!publicPath || !publicPath.startsWith('/uploads/')) return;
  fs.unlink(path.join(config.uploadDir, path.basename(publicPath)), () => {});
}

module.exports = { single, acceptedPath, removeUpload };
