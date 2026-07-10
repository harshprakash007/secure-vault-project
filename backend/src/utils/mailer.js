const nodemailer = require('nodemailer');

// Configure the SMTP transporter
const transporter = nodemailer.createTransport({
    host: process.env.EMAIL_HOST,
    port: process.env.EMAIL_PORT,
    secure: false, // true for port 465, false for 587
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
    },
});

// Function to send the verification email
exports.sendVerificationEmail = async (recipientEmail, token) => {
    // This points to the React route we will create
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
