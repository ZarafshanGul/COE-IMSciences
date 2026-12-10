const sanitizeHtml = require('sanitize-html');
const Event = require('../models/Event');

function validationError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function cleanText(value, maxLength) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength)
    : '';
}

function cleanDescription(value) {
  return sanitizeHtml(typeof value === 'string' ? value : '', {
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

function safeOptionalUrl(value, label) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') {
    throw validationError(`${label} must be a complete http or https URL.`);
  }
  const url = cleanText(value, 2048);
  if (!url) return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw validationError(`${label} must be a complete http or https URL.`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw validationError(`${label} must be a complete http or https URL.`);
  }
  return parsed.href;
}

function eventInput(body) {
  const title = cleanText(body.title, 160);
  const description = cleanDescription(body.description);
  if (!title) throw validationError('Event title is required.');
  if (!description || !sanitizeHtml(description, { allowedTags: [] }).trim()) {
    throw validationError('Full event description is required.');
  }
  if (body.eventDate && typeof body.eventDate !== 'string') {
    throw validationError('Enter a valid event date.');
  }
  const eventDate = body.eventDate ? new Date(body.eventDate) : null;
  if (eventDate && Number.isNaN(eventDate.getTime())) {
    throw validationError('Enter a valid event date.');
  }
  const status = body.status || 'draft';
  if (!['draft', 'published'].includes(status)) {
    throw validationError('Choose a valid event status.');
  }

  return {
    title,
    excerpt: cleanText(body.excerpt, 320),
    description,
    eventDate,
    category: cleanText(body.category, 80) || 'Event',
    venue: cleanText(body.venue, 160),
    registrationUrl: safeOptionalUrl(body.registrationUrl, 'Registration link'),
    socialPostUrl: safeOptionalUrl(body.socialPostUrl, 'Social post link'),
    status,
    isFeatured: body.isFeatured === 'on' && status === 'published',
  };
}

async function updateFeaturedEvent(eventId) {
  const session = await Event.startSession();
  try {
    await session.withTransaction(async () => {
      await Event.updateMany(
        { isFeatured: true, _id: { $ne: eventId } },
        { $set: { isFeatured: false } },
        { session }
      );
      await Event.updateOne(
        { _id: eventId, status: 'published' },
        { $set: { isFeatured: true } },
        { session }
      );
    });
  } finally {
    await session.endSession();
  }
}

module.exports = {
  cleanText,
  cleanDescription,
  slugBase,
  uniqueSlug,
  eventInput,
  updateFeaturedEvent,
};
