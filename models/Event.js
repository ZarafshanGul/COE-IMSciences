const mongoose = require('mongoose');

const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, required: true, trim: true, lowercase: true },
    excerpt: { type: String, trim: true, maxlength: 320, default: '' },
    description: { type: String, required: true },
    image: { type: String, required: true },
    eventDate: { type: Date },
    category: { type: String, trim: true, maxlength: 80, default: 'Event' },
    venue: { type: String, trim: true, maxlength: 160, default: '' },
    registrationUrl: { type: String, trim: true, default: '' },
    socialPostUrl: { type: String, trim: true, default: '' },
    status: { type: String, enum: ['draft', 'published'], default: 'draft', index: true },
    isFeatured: { type: Boolean, default: false },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

eventSchema.index({ slug: 1 }, { unique: true });
eventSchema.index({ status: 1, eventDate: -1, createdAt: -1 });
eventSchema.index(
  { isFeatured: 1 },
  { unique: true, partialFilterExpression: { isFeatured: true } }
);

module.exports = mongoose.models.Event || mongoose.model('Event', eventSchema);
