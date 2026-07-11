import nodemailer, { Transporter } from 'nodemailer';

// Configure the SMTP transporter
const transporter: Transporter = nodemailer.createTransport({
    host: process.env.EMAIL_HOST as string,
    port: parseInt(process.env.EMAIL_PORT as string, 10),
                                                            secure: false, // true for port 465, false for 587
                                                            auth: {
                                                                user: process.env.EMAIL_USER as string,
                                                                pass: process.env.EMAIL_PASS as string,
                                                            },
});

// Function to send the verification email (Account Creation)
export const sendVerificationEmail = async (recipientEmail: string, token: string): Promise<void> => {
    // This points to the React route
    const verifyUrl = `${process.env.FRONTEND_URL}/verify/${token}`;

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
