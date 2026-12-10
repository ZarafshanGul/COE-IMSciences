const fs = require('fs');
const path = require('path');
const multer = require('multer');
const crypto = require('crypto');
const imageType = require('image-type');

const uploadDirectory = path.resolve(
  __dirname,
  '..',
  process.env.EVENT_UPLOAD_DIR || 'public/uploads/events'
);
const allowedTypes = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

fs.mkdirSync(uploadDirectory, { recursive: true });

const receiveImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
}).single('image');

function parseUpload(req, res, next) {
  receiveImage(req, res, (error) => {
    if (error) {
      req.session.flash = {
        type: 'error',
        message: error.code === 'LIMIT_FILE_SIZE'
          ? 'Images must be 5 MB or smaller.'
          : 'The image upload could not be accepted.',
      };
      return res.redirect(req.params.id
        ? `/admin/events/${encodeURIComponent(req.params.id)}/edit`
        : '/admin/events/create');
    }
    next();
  });
}

async function saveImage(file) {
  if (!file) return null;
  const detected = await imageType(file.buffer);
  const extension = detected && allowedTypes.get(detected.mime);
  if (!extension) {
    const error = new Error('Choose a valid JPG, PNG, or WebP image.');
    error.status = 400;
    throw error;
  }
  const filename = `${crypto.randomUUID()}.${extension}`;
  const destination = path.join(uploadDirectory, filename);
  await fs.promises.writeFile(destination, file.buffer, { flag: 'wx', mode: 0o644 });
  return { filename, path: `/uploads/events/${filename}`, diskPath: destination };
}

async function removeImage(imagePath) {
  if (!imagePath || !/^\/uploads\/events\/[a-f0-9-]+\.(jpg|png|webp)$/i.test(imagePath)) {
    return;
  }
  const filename = path.basename(imagePath);
  await fs.promises.unlink(path.join(uploadDirectory, filename)).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

module.exports = { parseUpload, saveImage, removeImage };
