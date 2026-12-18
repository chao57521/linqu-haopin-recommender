'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const uploadDir = path.join(__dirname, '..', 'public', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const IMAGE_TYPES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif']
]);
// 视频：MP4 / WebM / QuickTime，限制 50MB
const VIDEO_TYPES = new Map([
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
  ['video/quicktime', '.mov']
]);
const IMAGE_MAX = 5 * 1024 * 1024;
const VIDEO_MAX = 50 * 1024 * 1024;
const FIELD_NAME = 'image';

function badRequest(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMAGE_MAX, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!IMAGE_TYPES.has(file.mimetype)) {
      return cb(badRequest('仅支持 JPG、PNG、WebP、GIF 格式的图片'));
    }
    cb(null, true);
  }
});

const videoParser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: VIDEO_MAX, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!VIDEO_TYPES.has(file.mimetype)) {
      return cb(badRequest('仅支持 MP4、WebM、MOV 格式的视频'));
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

function isRealVideo(file) {
  const b = file.buffer;
  if (!b || b.length < 12) return false;
  // MP4: bytes 4-7 为 'ftyp'
  if (b.length > 12 && b.toString('ascii', 4, 8) === 'ftyp') return true;
  // WebM/MKV: EBML 头 1A 45 DF A3
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return true;
  // MOV/QuickTime: bytes 4-7 为 'moov' 或 'mdat' 或 'wide'
  const brand = b.toString('ascii', 4, 8);
  return ['moov', 'mdat', 'wide'].includes(brand);
}

function writeFile(file, ext) {
  const name = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(uploadDir, name), file.buffer);
  return `/uploads/${name}`;
}

function saveUpload(file) {
  if (!file || !IMAGE_TYPES.has(file.mimetype)) throw badRequest('未收到有效图片');
  if (file.buffer.length > IMAGE_MAX) throw badRequest('图片不能超过 5MB');
  if (!isRealImage(file)) throw badRequest('文件内容不是有效的图片，请重新选择');
  return writeFile(file, IMAGE_TYPES.get(file.mimetype));
}

function saveVideo(file) {
  if (!file || !VIDEO_TYPES.has(file.mimetype)) throw badRequest('未收到有效视频');
  if (file.buffer.length > VIDEO_MAX) throw badRequest('视频不能超过 50MB');
  if (!isRealVideo(file)) throw badRequest('文件内容不是有效的视频，请重新选择');
  return writeFile(file, VIDEO_TYPES.get(file.mimetype));
}

function parse(req, res, next) {
  parser.single(FIELD_NAME)(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return next(badRequest('图片不能超过 5MB'));
    if (error.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest('一次只能上传一张图片'));
    return next(error);
  });
}

function parseVideo(req, res, next) {
  videoParser.single('video')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return next(badRequest('视频不能超过 50MB'));
    if (error.code === 'LIMIT_UNEXPECTED_FILE') return next(badRequest('一次只能上传一个视频'));
    return next(error);
  });
}

module.exports = {
  uploadDir,
  parse,
  saveUpload,
  parseVideo,
  saveVideo,
  FIELD_NAME,
  IMAGE_TYPES,
  VIDEO_TYPES
};
