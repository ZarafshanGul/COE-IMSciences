const express = require('express');
const controller = require('../controllers/adminController');
const {
  csrfProtection,
  requireAuth,
  loadCurrentUser,
  requireRole,
  flashLocals,
} = require('../middleware/auth');

const router = express.Router();

router.use(csrfProtection, flashLocals, loadCurrentUser);

router.get('/login', controller.getLogin);
router.post('/login', controller.loginLimiter, controller.postLogin);

router.use(requireAuth);
router.post('/logout', controller.postLogout);
router.get('/dashboard', controller.getDashboard);
router.get('/events', controller.getEvents);
router.get('/events/create', controller.getCreateEvent);
router.post('/events/create', controller.postCreateEvent);
router.get('/events/:id/edit', controller.getEditEvent);
router.post('/events/:id/edit', controller.postEditEvent);
router.get('/events/:id/preview', controller.getPreviewEvent);
router.post('/events/:id/status', controller.postEventStatus);
router.post('/events/:id/delete', requireRole('superadmin'), controller.postDeleteEvent);

router.get('/change-password', controller.getChangePassword);
router.post('/change-password', controller.postChangePassword);

router.get('/users', requireRole('superadmin'), controller.getUsers);
router.get('/users/create', requireRole('superadmin'), controller.getCreateUser);
router.post('/users/create', requireRole('superadmin'), controller.postCreateUser);
router.get('/users/:id/edit', requireRole('superadmin'), controller.getEditUser);
router.post('/users/:id/edit', requireRole('superadmin'), controller.postEditUser);
router.post('/users/:id/delete', requireRole('superadmin'), controller.postDeleteUser);
router.get('/users/:id/reset-password', requireRole('superadmin'), controller.getResetPassword);
router.post('/users/:id/reset-password', requireRole('superadmin'), controller.postResetPassword);

module.exports = router;
