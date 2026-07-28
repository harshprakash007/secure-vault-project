import Redis from 'ioredis';

// Use REDIS_URL if provided (e.g. by Upstash/Render), otherwise fallback to host/port/password
const redisClient = process.env.REDIS_URL 
  ? new Redis(process.env.REDIS_URL, {
      retryStrategy: (times) => Math.min(times * 50, 2000)
    })
  : new Redis({
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT as string, 10) || 6380,
      password: process.env.REDIS_PASSWORD || undefined,
      retryStrategy: (times) => Math.min(times * 50, 2000)
    });

redisClient.on('connect', () => {
    console.log('[System] Connected to Redis caching layer');
});

redisClient.on('error', (err) => {
    console.error('[System] Redis connection error:', err);
});

export default redisClient;
