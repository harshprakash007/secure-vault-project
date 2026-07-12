import Redis from 'ioredis';

// Connect to Redis. 
// Uses local port 6380 which we exposed in docker-compose.yml
const redisClient = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT as string, 10) || 6380,
    // Add reconnect strategy for resilience
    retryStrategy: (times) => {
        const delay = Math.min(times * 50, 2000);
        return delay;
    }
});

redisClient.on('connect', () => {
    console.log('[System] Connected to Redis caching layer');
});

redisClient.on('error', (err) => {
    console.error('[System] Redis connection error:', err);
});

export default redisClient;
