const jwtProvider = require('jsonwebtoken');
const cryptoModule = require('crypto');
const hashingProvider = require('bcryptjs');

const mintSessionToken = (subjectId) => {
    return jwtProvider.sign({ sub: subjectId }, process.env.SIGNING_KEY_PRIMARY, { expiresIn: '15m' });
};

const mintRenewalToken = (subjectId) => {
    return jwtProvider.sign({ sub: subjectId }, process.env.SIGNING_KEY_RENEWAL, { expiresIn: '7d' });
};

const generateVerificationCode = () => {
    return cryptoModule.randomInt(100000, 999999).toString();
};

const secureHashPayload = async (plaintextPayload) => {
    const entropySalt = await hashingProvider.genSalt(12);
    return hashingProvider.hash(plaintextPayload, entropySalt);
};

module.exports = {
    mintSessionToken,
    mintRenewalToken,
    generateVerificationCode,
    secureHashPayload
};
