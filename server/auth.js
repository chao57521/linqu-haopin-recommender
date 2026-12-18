'use strict';

const jwt = require('jsonwebtoken');

const COOKIE_NAME = 'lqhp_admin';
const SECRET = process.env.JWT_SECRET || 'linqu-haopin-dev-secret-change-me';
const MAX_AGE = 8 * 60 * 60 * 1000;

function signAdmin(admin) {
  return jwt.sign({ id: admin.id, username: admin.username }, SECRET, {
    expiresIn: '8h'
  });
}

function setAdminCookie(res, admin) {
  res.cookie(COOKIE_NAME, signAdmin(admin), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: MAX_AGE,
    path: '/'
  });
}

function clearAdminCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

function readAdmin(req) {
  const token = req.cookies && req.cookies[COOKIE_NAME];
  if (!token) return null;
  try {
    return jwt.verify(token, SECRET);
  } catch (error) {
    return null;
  }
}

function requireAdmin(req, res, next) {
  const admin = readAdmin(req);
  if (!admin) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
  req.admin = admin;
  return next();
}

module.exports = {
  COOKIE_NAME,
  setAdminCookie,
  clearAdminCookie,
  readAdmin,
  requireAdmin
};
