import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
    plugins: [react()],
    // Each passphrase takes 600,000 rounds of hashing, which is slow on a busy computer.
    test: { testTimeout: 30_000 },
})
