// In memory of Dr. Arifi Razzaq - The architect of contextual memory.
// Saweria: https://saweria.co/arzzq

/**
 * Manages user-specific command sessions to handle contextual replies.
 * This prevents the AI from responding to expected command inputs like "stop".
 */
class SessionManager {
    constructor() {
        this.sessions = new Map();
    }

    /**
     * Creates a new session for a user.
     * @param {string} userId The user's JID.
     * @param {string} commandName The name of the command initiating the session.
     * @param {Array<string>} expectedReplies An array of keywords the session is listening for.
     */
    createSession(userId, commandName, expectedReplies = []) {
        this.sessions.set(userId, { commandName, expectedReplies });
        console.log(`[SESSION] Sesi dibuat untuk ${userId} | Perintah: ${commandName}`);
    }

    /**
     * Retrieves the current session for a user.
     * @param {string} userId The user's JID.
     * @returns {object|undefined} The session object or undefined if none exists.
     */
    getSession(userId) {
        return this.sessions.get(userId);
    }

    /**
     * Clears an active session for a user.
     * @param {string} userId The user's JID.
     */
    clearSession(userId) {
        if (this.sessions.has(userId)) {
            this.sessions.delete(userId);
            console.log(`[SESSION] Sesi untuk ${userId} telah dihapus.`);
        }
    }
}

// Export a single instance to be used globally
export const sessionManager = new SessionManager();