import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios'; // Or import your custom axios instance if you have one

export default function VerifyEmail() {
    const { token } = useParams();
    const navigate = useNavigate();
    const [status, setStatus] = useState('Verifying your email... Please wait.');

    useEffect(() => {
        const verifyAccount = async () => {
            try {
                // Call your new backend endpoint
                // Adjust the URL if your backend runs on a different port/path
                const response = await axios.get(`http://localhost:5000/auth/verify/${token}`);
                
                setStatus('✅ ' + response.data.status);
                
                // Redirect to login after 3 seconds
                setTimeout(() => navigate('/login'), 3000);
            } catch (error) {
                // Show the specific error message from the backend, or a generic one
                setStatus('❌ ' + (error.response?.data?.fault || 'Verification failed.'));
            }
        };

        verifyAccount();
    }, [token, navigate]);

    return (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', textAlign: 'center', fontFamily: 'sans-serif' }}>
            <div style={{ padding: '2rem', border: '1px solid #ccc', borderRadius: '8px', maxWidth: '400px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
                <h2>Account Verification</h2>
                <p style={{ marginTop: '1rem', fontSize: '1.1rem', color: status.includes('❌') ? 'red' : 'green' }}>
                    {status}
                </p>
            </div>
        </div>
    );
}