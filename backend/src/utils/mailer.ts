import nodemailer, { Transporter } from 'nodemailer';

const emailPort = parseInt(process.env.EMAIL_PORT as string, 10) || 465;

// Configure the SMTP transporter
const transporter: Transporter = nodemailer.createTransport({
    host: process.env.EMAIL_HOST as string,
    port: emailPort,
    // Automatically sets to true if you use 465, false if 587
    secure: emailPort === 465,
    auth: {
        user: process.env.EMAIL_USER as string,
        pass: process.env.EMAIL_PASS as string,
    },
});

// ... Keep your sendVerificationEmail and sendMfaOtpEmail functions down here

// Function to send the verification email (Account Creation)
export const sendVerificationEmail = async (recipientEmail: string, token: string): Promise<void> => {
    // This points to the React route
    const verifyUrl = `${process.env.FRONTEND_URL}/verify/${token}`;

    if (process.env.EMAIL_USER === 'your_email@gmail.com' || !process.env.EMAIL_USER) {
        console.log(`\n\n[MOCK EMAIL] Verification Link for ${recipientEmail}:\n${verifyUrl}\n\n`);
        return;
    }

    await transporter.sendMail({
        from: `"Secure Vault" <${process.env.EMAIL_USER}>`,
        to: recipientEmail,
        subject: "Verify Your Secure Vault Account",
        text: `Welcome! Please verify your email by clicking this link: ${verifyUrl}`,
        html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Welcome to Secure Vault</h2>
        <p>Please verify your email address to activate your account.</p>
        <a href="${verifyUrl}" style="display: inline-block; padding: 10px 20px; background-color: #007bff; color: white; text-decoration: none; border-radius: 5px; margin: 15px 0;">Verify Email</a>
        <p style="color: #666; font-size: 14px;">This link will expire in 24 hours.</p>
        </div>
        `,
    });
};

// Function to send the MFA OTP during sign in
export const sendMfaOtpEmail = async (recipientEmail: string, otpCode: string): Promise<void> => {
    if (process.env.EMAIL_USER === 'your_email@gmail.com' || !process.env.EMAIL_USER) {
        console.log(`\n\n[MOCK EMAIL] OTP for ${recipientEmail}:\n${otpCode}\n\n`);
        return;
    }

    await transporter.sendMail({
        from: `"Secure Vault" <${process.env.EMAIL_USER}>`,
        to: recipientEmail,
        subject: "Your Secure Vault Login Code",
        text: `Your one-time login code is: ${otpCode}. It expires in 5 minutes.`,
        html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Secure Vault Login</h2>
        <p>Your one-time login code is:</p>
        <h1 style="font-size: 32px; letter-spacing: 5px; color: #007bff;">${otpCode}</h1>
        <p style="color: #666; font-size: 14px;">This code will expire in 5 minutes. Do not share it with anyone.</p>
        </div>
        `,
    });
};

export const sendPasswordResetEmail = async (recipientEmail: string, token: string): Promise<void> => {
    const resetUrl = `${process.env.FRONTEND_URL}/reset-password/${token}`;

    if (process.env.EMAIL_USER === 'your_email@gmail.com' || !process.env.EMAIL_USER) {
        console.log(`\n\n[MOCK EMAIL] Password Reset Link for ${recipientEmail}:\n${resetUrl}\n\n`);
        return;
    }

    await transporter.sendMail({
        from: `"Secure Vault" <${process.env.EMAIL_USER}>`,
        to: recipientEmail,
        subject: "Reset Your Secure Vault Password",
        text: `You requested a password reset. Click here to reset: ${resetUrl}`,
        html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Password Reset Request</h2>
        <p>You requested to reset your Secure Vault password. Click the button below to set a new password.</p>
        <a href="${resetUrl}" style="display: inline-block; padding: 10px 20px; background-color: #dc3545; color: white; text-decoration: none; border-radius: 5px; margin: 15px 0;">Reset Password</a>
        <p style="color: #666; font-size: 14px;">This link will expire in 15 minutes. If you did not request this, you can safely ignore this email.</p>
        </div>
        `,
    });
};
