const sanitizeHtml = require('sanitize-html');
const { decodeHTML } = require('entities');
const Event = require('../models/Event');

function validationError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function cleanText(value, maxLength) {
  return typeof value === 'string'
    ? decodeHTML(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength)
    : '';
}

function cleanDescription(value) {
  const html = typeof value === 'string' ? value.replace(/&amp;/gi, '&') : '';
  return sanitizeHtml(html, {
    allowedTags: [
      'h2', 'h3', 'p', 'strong', 'b', 'em', 'i', 'ul', 'ol', 'li',
      'a', 'br', 'blockquote',
    ],
    allowedAttributes: { a: ['href', 'target', 'rel'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer' }, true),
    },
  }).trim();
}

function slugBase(title) {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '');
  return slug || 'event';
}

async function uniqueSlug(title, excludeId) {
  const base = slugBase(title);
  let candidate = base;
  let suffix = 2;
  while (await Event.exists({
    slug: candidate,
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function eventInput(body) {
  const title = cleanText(body.title, 160);
  const description = cleanDescription(body.description);
  if (!title) throw validationError('Event title is required.');
  if (!description || !sanitizeHtml(description, { allowedTags: [] }).trim()) {
    throw validationError('Event description is required.');
  }
  const status = body.status || 'draft';
  if (!['draft', 'published'].includes(status)) {
    throw validationError('Choose a valid event status.');
  }
  const excerptHtml = sanitizeHtml(
    description.replace(/<\/(?:h[2-3]|p|li|blockquote)>/gi, ' '),
    { allowedTags: [] }
  );
  const excerpt = decodeHTML(excerptHtml).replace(/\s+/g, ' ').trim().slice(0, 320);

  return {
    title,
    category: cleanText(body.category, 80) || 'Event',
    excerpt,
    description,
    status,
    isFeatured: body.isFeatured === 'on' && status === 'published',
  };
}

async function updateFeaturedEvent(eventId) {
  await Event.updateOne(
    { _id: eventId, status: 'published' },
    { $set: { isFeatured: true } }
  );
}

module.exports = {
  cleanText,
  cleanDescription,
  slugBase,
  uniqueSlug,
  eventInput,
  updateFeaturedEvent,
};
