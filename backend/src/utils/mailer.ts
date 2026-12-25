import nodemailer, { Transporter } from 'nodemailer';
import { frontendUrl, isEmailConfigured } from '../config/env';

let transporter: Transporter | undefined;

const mailTransport = (): Transporter => {
    const port = Number(process.env.EMAIL_PORT) || 465;
    transporter ??= nodemailer.createTransport({
        host: process.env.EMAIL_HOST,
        port,
        secure: port === 465, // 587 starts in plain text and upgrades with STARTTLS
        requireTLS: port !== 465,
        auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
        // People are waiting for the page while this is sent, so give up quickly.
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
    });
    return transporter;
};

interface Message {
    to: string;
    subject: string;
    logLabel: string;
    secret: string;
    text: string;
    html: string;
}

const send = async ({ to, subject, logLabel, secret, text, html }: Message): Promise<void> => {
    if (!isEmailConfigured()) {
        console.log(`\n\n[MOCK EMAIL] ${logLabel} for ${to}:\n${secret}\n\n`);
        return;
    }
    await mailTransport().sendMail({
        from: `"Secure Vault" <${process.env.EMAIL_USER}>`,
        to: { name: '', address: to }, // as an object, so it is never read as a list of addresses
        subject,
        text,
        html: `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">${html}</div>`,
    });
};

/** The accent colour of the app. */
const GREEN = '#0b5d43';
const button = (url: string, label: string): string =>
    `<a href="${url}" style="display: inline-block; padding: 10px 20px; background-color: ${GREEN}; color: white; text-decoration: none; border-radius: 5px; margin: 15px 0;">${label}</a>`;
const note = (text: string): string => `<p style="color: #666; font-size: 14px;">${text}</p>`;

/** The token comes after "#", which browsers never send, so it stays out of web server logs. */
export const sendVerificationEmail = async (recipientEmail: string, token: string): Promise<void> => {
    const url = `${frontendUrl()}/verify#${token}`;
    await send({
        to: recipientEmail,
        subject: 'Verify Your Secure Vault Account',
        logLabel: 'Verification Link',
        secret: url,
        text: `Welcome! Please verify your email by opening this link: ${url} (it expires in 24 hours)`,
        html: `<h2>Welcome to Secure Vault</h2>
            <p>Please verify your email address to activate your account.</p>
            ${button(url, 'Verify Email')}
            ${note('This link will expire in 24 hours.')}`,
    });
};

export const sendMfaOtpEmail = async (recipientEmail: string, otpCode: string): Promise<void> => {
    await send({
        to: recipientEmail,
        subject: 'Your Secure Vault Login Code',
        logLabel: 'OTP',
        secret: otpCode,
        text: `Your one-time login code is: ${otpCode}. It expires in 5 minutes.`,
        html: `<h2>Secure Vault Login</h2>
            <p>Your one-time login code is:</p>
            <h1 style="font-size: 32px; letter-spacing: 5px; color: ${GREEN};">${otpCode}</h1>
            ${note('This code will expire in 5 minutes. Do not share it with anyone.')}`,
    });
};

export const sendPasswordResetEmail = async (recipientEmail: string, token: string): Promise<void> => {
    const url = `${frontendUrl()}/reset-password#${token}`;
    await send({
        to: recipientEmail,
        subject: 'Reset Your Secure Vault Password',
        logLabel: 'Password Reset Link',
        secret: url,
        text: `You requested a password reset. Open this link to choose a new password: ${url} (it expires in 15 minutes)`,
        html: `<h2>Password Reset Request</h2>
            <p>You requested to reset your Secure Vault password. Click the button below to set a new password.</p>
            ${button(url, 'Reset Password')}
            ${note('This link will expire in 15 minutes. If you did not request this, you can safely ignore this email.')}`,
    });
};

export const sendUsesGoogleEmail = async (recipientEmail: string): Promise<void> => {
    const url = `${frontendUrl()}/auth/identify`;
    await send({
        to: recipientEmail,
        subject: 'Your Secure Vault Account Uses Google',
        logLabel: 'Google Sign-In Reminder',
        secret: url,
        text: `You asked to reset your password, but your account has none: you sign in with Google. Sign in here: ${url}`,
        html: `<h2>You sign in with Google</h2>
            <p>You asked to reset your password, but your Secure Vault account has none. Use "Continue with Google" to sign in.</p>
            ${button(url, 'Sign In')}
            ${note('If you did not request this, you can safely ignore this email.')}`,
    });
};

export const sendGoogleLinkedEmail = async (recipientEmail: string): Promise<void> => {
    await send({
        to: recipientEmail,
        subject: 'Your Secure Vault Account Now Uses Google',
        logLabel: 'Google Linked Notice',
        secret: 'The old password no longer works.',
        text: 'Your Secure Vault account now uses Google sign-in. Its old password no longer works, and every other device was signed out.',
        html: `<h2>Your account now uses Google</h2>
            <p>From now on, sign in with "Continue with Google". Your old password no longer works, and every other device was signed out.</p>`,
    });
};
