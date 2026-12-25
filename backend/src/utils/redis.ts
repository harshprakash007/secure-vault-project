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

/** Node leaves the message empty when a host has several addresses and all of them fail. */
const reasonOf = (err: NodeJS.ErrnoException): string => err.message || err.code || err.name;

redisClient.on('error', (err: Error) => {
    console.error('[System] Redis connection error:', reasonOf(err));
});

/** Sessions and rate limits live in Redis, so without it every request would fail. */
export const assertRedisReachable = async (client: Redis = redisClient, tries = 5): Promise<void> => {
    // A server that never answers takes 10 seconds a connection, far longer than one that refuses.
    const deadline = Date.now() + 20_000;
    let reason = '';
    const remember = (err: Error): void => { reason = reasonOf(err); };
    client.on('error', remember);
    try {
        for (let attempt = 1; ; attempt++) {
            try {
                await client.ping();
                return;
            } catch (err) {
                if (attempt === tries || Date.now() > deadline) {
                    throw new Error(
                        `Redis cannot be used (${reason || reasonOf(err as Error)}). Check REDIS_URL. ` +
                        'If the provider requires TLS, as Upstash does, it must start with rediss://'
                    );
                }
            }
        }
    } finally {
        client.off('error', remember);
    }
};

export default redisClient;
