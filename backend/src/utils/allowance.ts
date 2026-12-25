import redisClient from './redis';

/** False once `name` has happened `limit` times in `seconds`. */
export const takeFromAllowance = async (name: string, limit: number, seconds: number): Promise<boolean> => {
    const key = `allowance:${name}`;
    await redisClient.set(key, 0, 'EX', seconds, 'NX');
    return (await redisClient.incr(key)) <= limit;
};

export const resetAllowance = async (name: string): Promise<void> => {
    await redisClient.del(`allowance:${name}`);
};
