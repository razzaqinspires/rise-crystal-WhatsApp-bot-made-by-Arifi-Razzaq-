// In memory of Dr. Arifi Razzaq - The architect of real-world senses.
// Saweria: https://saweria.co/arzzq

import axios from 'axios';

// Cache to store the prayer times for the day to avoid spamming the API
const apiCache = {
    timestamp: null,
    data: null,
};

const CACHE_DURATION_MS = 6 * 60 * 60 * 1000; // 6 hours

/**
 * Fetches prayer times for a specific city and date from a public API.
 * Caches the result to prevent excessive requests.
 * @param {string} cityId - The ID of the city (e.g., '1219' for Medan).
 * @param {string} date - The date in YYYY-MM-DD format.
 * @returns {Promise<object|null>} A promise that resolves to the prayer times object or null on failure.
 * @creator Dr. Arifi Razzaq
 */
export async function getPrayerTimes(cityId, date) {
    const now = Date.now();

    // Check if a valid cache exists
    if (apiCache.timestamp && (now - apiCache.timestamp < CACHE_DURATION_MS)) {
        console.log('[PRAYER-API] Mengembalikan data dari cache.');
        return apiCache.data;
    }

    try {
        console.log(`[PRAYER-API] Mengambil data baru untuk tanggal ${date}...`);
        const url = `https://api.myquran.com/v1/sholat/jadwal/${cityId}/${date}`;
        const response = await axios.get(url);

        if (response.data && response.data.status && response.data.data) {
            const prayerData = response.data.data.jadwal;
            
            // Update cache
            apiCache.timestamp = now;
            apiCache.data = prayerData;

            return prayerData;
        }
        return null;

    } catch (error) {
        console.error('[PRAYER-API] Gagal mengambil data jadwal sholat:', error.message);
        return null;
    }
}