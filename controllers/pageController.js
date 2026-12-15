const Center    = require('../models/Center');
const Course    = require('../models/Course');
const fallback  = require('../data/fallback');
const Event = require('../models/Event');
const sanitizeHtml = require('sanitize-html');
const { cleanDescription, cleanText } = require('../services/eventService');

// ---- helpers -----------------------------------------------
function getCentersWithCourses() {
  // coursesByCenter values are now {title, slug} objects — pass them through as-is
  return fallback.centers.map((center) => ({
    ...center,
    courses: fallback.coursesByCenter[center.slug] || [],
  }));
}

// ---- page renderers ----------------------------------------

exports.renderHome = async (req, res) => {
  res.render('index', {
    pageTitle: 'COE IMSciences',
    activeNav:  'home',
    hubFeatures:      fallback.hubFeatures,
    spokeInstitutes:  fallback.spokeInstitutes,
    courseCategories: fallback.allCourseCategories,
    heroSlides:       fallback.heroSlides,
    footerSpokes:     fallback.footerSpokes,
  });
};

exports.renderCourses = async (req, res) => {
  const centers = getCentersWithCourses();
  res.render('courses', {
    pageTitle:   'Courses | COE IMSciences',
    activeNav:   'courses',
    centers,
    imsCourses:  fallback.imsCourses,
    prevCourses: fallback.prevCourses,
    footerSpokes: fallback.footerSpokes,
  });
};

exports.renderCourse = (req, res) => {
  const baseCourse = fallback.courseDetails[req.params.slug];
  if (!baseCourse) {
    return res.status(404).render('404', {
      pageTitle:   '404 | COE IMSciences',
      activeNav:   '',
      footerSpokes: fallback.footerSpokes,
    });
  }
  const center = fallback.centers.find(({ slug }) => slug === req.query.center)
    || fallback.centers.find(({ type }) => type === 'hub');
  const offering = fallback.courseOfferingsByCenter[center?.slug]?.[req.params.slug];
  const courseDetails = offering ? { ...baseCourse, ...offering } : baseCourse;
  const course = {
    ...courseDetails,
    registrationsOpen: Boolean(
      center?.registrationsOpen
      && courseDetails.applyLink
      && (offering || baseCourse.registrationsOpen)
    ),
  };
  res.render('course-detail', {
    pageTitle:   `${course.title} | ${course.contactEmail ? 'Admissions' : 'COE IMSciences'}`,
    activeNav:   'courses',
    course,
    footerSpokes: fallback.footerSpokes,
  });
};

exports.renderFaq = async (req, res) => {
  res.render('faq', {
    pageTitle:   'FAQ | COE IMSciences',
    activeNav:   'faq',
    faqs:        fallback.faqs,
    footerSpokes: fallback.footerSpokes,
  });
};

exports.renderEvents = async (req, res, next) => {
  try {
    const requestedPage = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = 9;
    let featuredEvents = await Event.find({ status: 'published', isFeatured: true })
      .sort({ eventDate: -1, createdAt: -1 })
      .lean();
    if (!featuredEvents.length) {
      const latestEvent = await Event.findOne({ status: 'published' })
        .sort({ createdAt: -1 })
        .lean();
      featuredEvents = latestEvent ? [latestEvent] : [];
    }
    featuredEvents = featuredEvents.map((event) => ({
      ...event,
      title: cleanText(event.title, 160),
      category: cleanText(event.category, 80) || 'Event',
      excerpt: cleanText(event.excerpt, 320),
    }));
    const filter = { status: 'published' };
    if (featuredEvents.length) {
      filter._id = { $nin: featuredEvents.map((event) => event._id) };
    }
    const total = await Event.countDocuments(filter);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, pages);
    const eventList = await Event.find(filter)
      .sort({ eventDate: -1, createdAt: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean();
    const events = eventList.map((event) => ({
      ...event,
      title: cleanText(event.title, 160),
      category: cleanText(event.category, 80) || 'Event',
      excerpt: cleanText(event.excerpt, 320),
    }));
    res.render('events', {
      pageTitle: 'Events & Updates | CoE IMSciences',
      pageDescription: 'Latest events and updates from the Centre of Excellence for Digital and High-Tech Skills.',
      activeNav: 'events',
      featuredEvents,
      events,
      page,
      pages,
      footerSpokes: fallback.footerSpokes,
    });
  } catch (error) {
    next(error);
  }
};

exports.renderEvent = async (req, res, next) => {
  try {
    const event = await Event.findOne({ slug: req.params.slug, status: 'published' }).lean();
    if (!event) {
      return res.status(404).render('404', {
        pageTitle: 'Event Not Found | CoE IMSciences',
        activeNav: 'events',
        footerSpokes: fallback.footerSpokes,
      });
    }

    res.render('event-detail', {
      pageTitle: `${cleanText(event.title, 160)} | CoE IMSciences`,
      pageDescription: event.excerpt || sanitizeHtml(event.description, { allowedTags: [] }).slice(0, 160),
      activeNav: 'events',
      event: {
        ...event,
        title: cleanText(event.title, 160),
        category: cleanText(event.category, 80) || 'Event',
        description: cleanDescription(event.description),
      },
      preview: false,
      footerSpokes: fallback.footerSpokes,
    });
  } catch (error) {
    next(error);
  }
};

exports.renderSpokePage = (req, res, next) => {
  const spokePage = fallback.spokePages[req.params.spoke];
  if (!spokePage) {
    return next();
  }
  const center = fallback.centers.find(({ slug }) => slug === req.params.spoke);
  const spoke = {
    ...spokePage,
    registrationsOpen: Boolean(center?.registrationsOpen && spokePage.applyLink),
  };
  res.render('spoke-admissions', {
    pageTitle:   `${spoke.title} | Admissions | COE IMSciences`,
    activeNav:   '',
    spoke,
    footerSpokes: fallback.footerSpokes,
  });
};

exports.renderLogin = async (req, res) => {
  res.render('login', {
    pageTitle:   'Apply / Login | COE IMSciences',
    activeNav:   'login',
    footerSpokes: fallback.footerSpokes,
  });
};

exports.render404 = (req, res) => {
  res.status(404).render('404', {
    pageTitle:   '404 | COE IMSciences',
    activeNav:   '',
    footerSpokes: fallback.footerSpokes,
  });
};
