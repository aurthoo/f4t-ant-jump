// Free4Talk Integration for Ant Jump
// Based on Free4Talk External App Integration Protocol

const ROLE = {
    OWNER: 'OWNER', // The user who opened the app and created the session.
    GUEST: 'GUEST', // The user who joined an existing app session.
};

const DISPLAY_MODE = {
    NORMAL: 'NORMAL', // Display the app in its normal view.
    MINIMIZED: 'MINIMIZED', // Display the app in a small floating window. (NOTE: in this mode, you should mute your app's sound)
};

const MAIN_STATE = {
    me: { id: '', role: '' }, // { id: String, role: 'OWNER' | 'GUEST' }
    participantList: [], // Array<{ id: String, role: 'OWNER' | 'GUEST' }>
    displayMode: '', // 'NORMAL' | 'MINIMIZED'
};

// Initialize Free4Talk object
const free4Talk = window.Free4Talk();

// ========================
// Handler free4talk events;

window.addEventListener('free4talk:me', event => {
    const { from, data: me } = event.detail;
    console.info('FROM', from, 'me', me);
    MAIN_STATE.me = me;
    // Render to UI
    const meElement = document.querySelector('#ant-me');
    if (meElement) {
        meElement.textContent = JSON.stringify(MAIN_STATE.me);
    }
});

window.addEventListener('free4talk:participant-list', event => {
    const { from, data: participantList } = event.detail;
    console.info('FROM', from, 'participantList', participantList);
    MAIN_STATE.participantList = participantList;
    // Render to UI
    const participantListElement = document.querySelector('#ant-participant-list');
    if (participantListElement) {
        participantListElement.textContent = JSON.stringify(
            MAIN_STATE.participantList
        );
    }
});

window.addEventListener('free4talk:display-mode', event => {
    const { from, data: displayMode } = event.detail;
    console.info('FROM', from, 'displayMode', displayMode);
    MAIN_STATE.displayMode = displayMode;
    // Switch display mode handling
    const isMinimized = displayMode === DISPLAY_MODE.MINIMIZED;

    // When minimized, mute the app sound
    if (isMinimized) {
        // Notify the game to mute sound
        if (window.toggleMuted) {
            window.toggleMuted();
        }
        const displayModeElement = document.querySelector('#ant-display-mode');
        if (displayModeElement) {
            displayModeElement.textContent = JSON.stringify(displayMode);
        }
    } else {
        // Unmute the app sound
        if (window.toggleMuted) {
            window.toggleMuted();
        }
        const displayModeElement = document.querySelector('#ant-display-mode');
        if (displayModeElement) {
            displayModeElement.textContent = JSON.stringify(displayMode);
        }
    }
});

window.addEventListener('free4talk:message', event => {
    const { from, data: message } = event.detail;
    console.info('FROM', from, 'message', message);
    // Display received message in UI
    const messagesElement = document.querySelector('#ant-messages');
    if (messagesElement) {
        messagesElement.textContent += `[${from}]: ${message}\n`;
    }
});

window.addEventListener('free4talk:ready', event => {
    const { from, data } = event.detail;
    console.info('FROM', from, 'ready', data);
    const { me } = MAIN_STATE;

    // Handle app event for Owner or Guest
    if (me.role === ROLE.OWNER) {
        // Owner-specific handler - could start the game, etc.
        console.info('App is owned by current user');
        // Example: start the game after receiving READY
        if (window.startGame) {
            window.startGame();
        }
    }

    if (me.role === ROLE.GUEST) {
        // Guest-specific handler
        console.info('App is a guest in existing session');
    }
});

// ========================
// after all setup event listener, send ready to free4talk
free4Talk.sendReady();

// ========================
// Set up external-facing functions for integration with Ant Jump game

// Export functions that can be called from Game.tsx or other components
window.antFree4Talk = {
    // Get current participant ID
    getMyId: () => MAIN_STATE.me.id,

    // Get current role
    getMyRole: () => MAIN_STATE.me.role,

    // Get participant list
    getParticipantList: () => MAIN_STATE.participantList,

    // Get display mode
    getDisplayMode: () => MAIN_STATE.displayMode,

    // Send a message to another participant
    sendMessage: (to, message) => {
        free4Talk.sendMessage(to, message);
    },

    // Send TCP message
    sendTcpMessage: (to, message) => {
        free4Talk.sendTcpMessage(to, message);
    },

    // Send UDP message
    sendUdpMessage: (to, message) => {
        free4Talk.sendUdpMessage(to, message);
    },

    // Render participant name iframe
    renderName: (id, styles = {}) => {
        const iframe = free4Talk.createClientIframe
            ? free4Talk.createClientIframe('name', id, styles)
            : null;
        return iframe;
    },

    // Render participant avatar iframe
    renderAvatar: (id, styles = {}) => {
        const iframe = free4Talk.createClientIframe
            ? free4Talk.createClientIframe('avatar', id, styles)
            : null;
        return iframe;
    },

    // Toggle mute state (integrated with game store)
    toggleMuted: () => {
        if (window.toggleMuted) {
            window.toggleMuted();
        }
    }
};