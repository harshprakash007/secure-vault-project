import Redis, { RedisOptions } from 'ioredis';

const options: RedisOptions = {
    retryStrategy: times => Math.min(times * 50, 2000),
    // Fail after a few tries instead of holding requests for minutes.
    maxRetriesPerRequest: 3,
};

const redisClient = process.env.REDIS_URL
    ? new Redis(process.env.REDIS_URL, options)
    : new Redis({
        ...options,
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6380,
        password: process.env.REDIS_PASSWORD || undefined,
    });

redisClient.on('error', (err: Error) => {
    console.error('[System] Redis connection error:', err.message);
});

export default redisClient;
