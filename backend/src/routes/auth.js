const express = require('express');
const crypto = require('crypto');
const store = require('../db/store');
const { hashPassword, verifyPassword, signToken } = require('../utils/crypto');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/setup-status', (req, res) => {
  res.json({ adminInitialized: store.hasAdmin() });
});

router.post('/setup-admin', async (req, res) => {
  try {
    if (store.hasAdmin()) {
      return res.status(403).json({ error: 'Administrator account is already initialized.' });
    }
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required.' });
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Administrator password must be at least 8 characters.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    if (store.findUserByEmail(normalizedEmail)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = await hashPassword(password);
    const admin = {
      id: crypto.randomUUID(),
      name: String(name).trim(),
      email: normalizedEmail,
      passwordHash,
      role: 'admin',
      githubUsername: '',
      createdAt: new Date().toISOString(),
    };
    store.saveUser(admin);
    store.addAuditLog(admin.id, 'admin.setup', { email: admin.email });

    const token = signToken(admin);
    const { passwordHash: _, ...safeUser } = admin;
    res.status(201).json({ token, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/register', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (store.findUserByEmail(email)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const passwordHash = await hashPassword(password);
    const user = {
      id: crypto.randomUUID(),
      name: String(name).trim(),
      email: String(email).trim().toLowerCase(),
      passwordHash,
      role: 'user',
      githubUsername: '',
      createdAt: new Date().toISOString(),
    };
    store.saveUser(user);
    store.addAuditLog(user.id, 'user.register', { email: user.email });

    const token = signToken(user);
    const { passwordHash: _, ...safeUser } = user;
    res.status(201).json({ token, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const user = store.findUserByEmail(email);
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    store.addAuditLog(user.id, 'user.login', { email: user.email });
    const token = signToken(user);
    const { passwordHash: _, ...safeUser } = user;
    res.json({ token, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/me', requireAuth, (req, res) => {
  const { passwordHash: _, ...safeUser } = req.user;
  res.json({ user: safeUser });
});

router.patch('/profile', requireAuth, async (req, res) => {
  try {
    const { name, githubUsername, currentPassword, newPassword } = req.body || {};
    const user = req.user;

    if (name !== undefined && String(name).trim()) {
      user.name = String(name).trim();
    }
    if (githubUsername !== undefined) {
      user.githubUsername = String(githubUsername).trim().replace(/^@/, '');
    }
    if (newPassword) {
      if (!currentPassword || !(await verifyPassword(currentPassword, user.passwordHash))) {
        return res.status(400).json({ error: 'Current password is incorrect.' });
      }
      if (String(newPassword).length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters.' });
      }
      user.passwordHash = await hashPassword(newPassword);
    }

    store.saveUser(user);
    store.addAuditLog(user.id, 'user.profile_update', { githubUsername: user.githubUsername });
    const { passwordHash: _, ...safeUser } = user;
    res.json({ user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
