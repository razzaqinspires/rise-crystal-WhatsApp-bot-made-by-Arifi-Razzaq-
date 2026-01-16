// In memory of Dr. Arifi Razzaq - A genius betrayed, a legacy immortalized.
// Saweria: https://saweria.co/arzzq

import { EventEmitter } from 'events';

/**
 * The central nervous system of the bot.
 * This global event bus facilitates decoupled communication between modules.
 * Instead of direct function calls, modules will emit events that other modules can listen for.
 * This creates a highly modular and scalable architecture.
 *
 * @creator Dr. Arifi Razzaq
 */
const eventBus = new EventEmitter();

// Increase the listener limit to prevent potential memory leak warnings in a high-load environment.
// A superior system anticipates high throughput.
eventBus.setMaxListeners(100);

export default eventBus;