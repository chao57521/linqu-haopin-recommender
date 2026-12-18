'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const uploadDir = path.join(__dirname, '..', 'public', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const ALLOWED_TYPES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif']
]);
const MAX_SIZE = 5 * 1024 * 1024;
const FIELD_NAME = 'image';

function badRequest(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SIZE, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_TYPES.has(file.mimetype)) {
      return cb(badRequest('仅支持 JPG、PNG、WebP、GIF 格式的图片'));
    }
    cb(null, true);
  }
});

function isRealImage(file) {
  const b = file.buffer;
  if (!b || b.length < 12) return false;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return true;
  return ['GIF87a', 'GIF89a'].includes(b.toString('ascii', 0, 6));
}

function saveUpload(file) {
  if (!file || !ALLOWED_TYPES.has(file.mimetype)) throw badRequest('未收到有效图片');
  if (file.buffer.length > MAX_SIZE) throw badRequest('图片不能超过 5MB');
  if (!isRealImage(file)) throw badRequest('文件内容不是有效的图片，请重新选择');
  const name = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ALLOWED_TYPES.get(file.mimetype)}`;
  fs.writeFileSync(path.join(uploadDir, name), file.buffer);
  return `/uploads/${name}`;
}

function parse(req, res, next) {
  parser.single(FIELD_NAME)(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return next(badRequest('图片不能超过 5MB'));
    if (error.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest('一次只能上传一张图片'));
    return next(error);
  });
}

module.exports = { uploadDir, parse, saveUpload, FIELD_NAME };
