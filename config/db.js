const mongoose = require('mongoose');

// In serverless environments (Vercel) the module can be re-invoked many times
// without a cold start, so we cache the connection promise on the global
// object to avoid opening a new connection on every request.
let cached = global.__mongooseConn;

if (!cached) {
  cached = global.__mongooseConn = { conn: null, promise: null };
}

async function removeLegacyFeaturedIndex(collection) {
  let indexes;
  try {
    indexes = await collection.indexes();
  } catch (error) {
    if (error.code === 26 || error.codeName === 'NamespaceNotFound') return;
    throw error;
  }
  const legacyIndex = indexes.find((index) =>
    index.unique === true
    && index.key
    && index.key.isFeatured === 1
    && Object.keys(index.key).length === 1
    && index.partialFilterExpression
    && index.partialFilterExpression.isFeatured === true
  );
  if (legacyIndex) await collection.dropIndex(legacyIndex.name);
}

async function connectDB() {
  if (cached.conn) {
    return cached.conn;
  }

  const uri = process.env.MONGODB_URI;

  if (!uri) {
    console.warn(
      '[db] MONGODB_URI is not set. Database-backed pages and the Events CMS are unavailable.'
    );
    return null;
  }

  if (!cached.promise) {
    mongoose.set('strictQuery', true);

    cached.promise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 8000,
      })
      .then(async (mongooseInstance) => {
        try {
          await removeLegacyFeaturedIndex(mongooseInstance.connection.collection('events'));
        } catch (error) {
          console.error(`[db] Event featured-index migration failed: ${error.message}`);
          cached.promise = null;
          return null;
        }
        console.log('[db] MongoDB connected');
        return mongooseInstance;
      })
      .catch((err) => {
        console.error('[db] MongoDB connection failed. Check MONGODB_URI and Atlas network access.');
        cached.promise = null;
        return null;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

function isDBConnected() {
  return mongoose.connection.readyState === 1;
}

module.exports = { connectDB, isDBConnected, removeLegacyFeaturedIndex };
