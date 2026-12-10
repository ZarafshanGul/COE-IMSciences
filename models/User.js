const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['superadmin', 'content_manager'], default: 'content_manager' },
    isInitialSuperAdmin: { type: Boolean, default: false, immutable: true },
    isActive: { type: Boolean, default: true },
    canPublish: { type: Boolean, default: false },
    canUnpublish: { type: Boolean, default: false },
    authVersion: { type: Number, default: 0 },
    lastLogin: { type: Date },
  },
  { timestamps: true }
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index(
  { isInitialSuperAdmin: 1 },
  { unique: true, partialFilterExpression: { isInitialSuperAdmin: true } }
);

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
