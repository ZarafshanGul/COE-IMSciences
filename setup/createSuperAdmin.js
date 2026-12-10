require('dotenv').config();

const readline = require('readline');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const { connectDB, isDBConnected } = require('../config/db');

function readHidden(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    return Promise.reject(new Error('Run this setup command in an interactive terminal.'));
  }
  return new Promise((resolve, reject) => {
    let value = '';
    const onData = (key) => {
      if (key === '\u0003') {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        reject(new Error('Setup cancelled.'));
      } else if (key === '\r' || key === '\n') {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(value);
      } else if (key === '\u0008' || key === '\u007f') {
        value = value.slice(0, -1);
      } else if (key >= ' ') {
        value += key;
      }
    };

    process.stdout.write(prompt);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.setRawMode(true);
    process.stdin.on('data', onData);
  });
}

async function main() {
  const email = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Set a valid SUPER_ADMIN_EMAIL in the server environment first.');
  }
  if (!(await connectDB()) || !isDBConnected()) {
    throw new Error('MongoDB is unavailable; verify MONGODB_URI and try again.');
  }
  if (await User.exists({ role: 'superadmin' })) {
    throw new Error('A Super Admin already exists. No account was changed.');
  }

  const password = await readHidden('New Super Admin password (minimum 12 characters): ');
  const confirmation = await readHidden('Confirm password: ');
  if (password.length < 12 || password.length > 72
      || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('Password must be 12 to 72 characters and no more than 72 bytes.');
  }
  if (password !== confirmation) throw new Error('Passwords do not match.');
  if (await User.exists({ email })) {
    throw new Error('That email is already assigned to an account. No account was changed.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await User.create({
    name: 'Super Admin',
    email,
    passwordHash,
    role: 'superadmin',
    isInitialSuperAdmin: true,
    isActive: true,
    canPublish: true,
    canUnpublish: true,
  });
  console.log('Initial Super Admin created. Store the password securely; it cannot be recovered.');
}

main()
  .catch((error) => {
    console.error(`[setup] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    const mongoose = require('mongoose');
    if (mongoose.connection.readyState) await mongoose.connection.close();
  });
