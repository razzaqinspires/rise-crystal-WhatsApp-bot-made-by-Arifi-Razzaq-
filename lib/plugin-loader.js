// lib/plugin-loader.js
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import config from '../config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const plugins = new Map();         // key: commandName or alias -> plugin object
export const categories = new Map();     // key: categoryName -> Array<plugin>
const pluginPath = path.join(__dirname, '../plugins');
const debounceTimers = new Map();        // filename -> timeout id

// Helper: get category from a plugin file path (relative to pluginPath)
function getCategoryFromPath(filePath) {
  const rel = path.relative(pluginPath, filePath); // e.g., "core/ping.js" or "ping.js"
  const parts = rel.split(path.sep).filter(Boolean);
  if (parts.length <= 1) return 'root';
  return parts[0];
}

// Helper: remove previous registrations of a plugin (by plugin.name)
function removePluginRegistrations(pluginName) {
  for (const [key, value] of plugins.entries()) {
    if (value && value.name === pluginName) {
      plugins.delete(key);
    }
  }
  // also remove from categories map entries
  for (const [cat, arr] of categories.entries()) {
    const filtered = arr.filter(p => p.name !== pluginName);
    if (filtered.length !== arr.length) categories.set(cat, filtered);
  }
}

// Helper: register plugin into plugins map and categories map
function registerPlugin(plugin, filePath, categoryName = 'root') {
  // normalize plugin structure
  plugin._filePath = filePath;
  plugin.category = plugin.category || categoryName || 'root';

  // purge previous
  removePluginRegistrations(plugin.name);

  // add into plugins map by name + aliases
  plugins.set(plugin.name, plugin);
  if (plugin.aliases && Array.isArray(plugin.aliases)) {
    for (const alias of plugin.aliases) {
      // avoid overwriting real plugin.name mapping
      if (!plugins.has(alias)) plugins.set(alias, plugin);
    }
  }

  // add into categories map
  const arr = categories.get(plugin.category) || [];
  // avoid duplicates
  if (!arr.find(p => p.name === plugin.name)) {
    arr.push(plugin);
    categories.set(plugin.category, arr);
  }
}

// Reload single plugin file (hot / initial)
async function reloadPlugin(filePath) {
  try {
    const fileUrl = new URL(`file://${filePath}`);
    // bust ESM cache by adding timestamp
    const module = await import(`${fileUrl.href}?t=${Date.now()}`);
    const plugin = module.default;

    if (!plugin || !plugin.name) {
      console.warn(`[PLUGIN-LOAD] Invalid plugin exported in ${filePath} (missing default export or name)`);
      return;
    }

    const categoryName = getCategoryFromPath(filePath);
    registerPlugin(plugin, filePath, categoryName);

    console.log(`[PLUGIN-LOAD] Loaded plugin: ${plugin.name} (category: ${categoryName})`);
  } catch (err) {
    console.error(`[PLUGIN-LOAD] Failed to load plugin ${filePath}:`, err);
  }
}

/**
 * Determine deterministic category ordering:
 * - If config.pluginCategoriesOrder (array) exists -> use that order for categories present on disk
 * - Else: put 'core' first (if exists), then other dirs sorted alphabetically
 */
async function determineCategoryOrder() {
  // read entries at pluginPath
  let dirEntries = [];
  try {
    const raw = await fs.promises.readdir(pluginPath, { withFileTypes: true });
    dirEntries = raw.filter(e => e.isDirectory()).map(d => d.name);
  } catch (e) {
    // pluginPath might be missing or empty
    return [];
  }

  const configured = Array.isArray(config.pluginCategoriesOrder) ? config.pluginCategoriesOrder.slice() : [];
  const present = Array.from(new Set(dirEntries));

  let ordered = [];
  if (configured.length > 0) {
    // first add configured categories that actually exist
    for (const c of configured) {
      if (present.includes(c)) ordered.push(c);
    }
    // append any remaining categories (alphabetic)
    const remainder = present.filter(p => !configured.includes(p)).sort();
    ordered = ordered.concat(remainder);
  } else {
    // default: 'core' first (if present), then rest alpha
    if (present.includes('core')) {
      ordered.push('core');
      const rest = present.filter(p => p !== 'core').sort();
      ordered = ordered.concat(rest);
    } else {
      ordered = present.sort();
    }
  }
  return ordered;
}

/**
 * Load all plugins deterministically:
 * - load top-level files in pluginPath root (if any) alphabetically
 * - then load categories in deterministic order, files inside each category alphabetically
 */
export async function loadPlugins() {
  // clear existing maps
  plugins.clear();
  categories.clear();

  // ensure pluginPath exists
  try {
    await fs.promises.access(pluginPath);
  } catch {
    console.warn(`[PLUGIN-LOADER] plugins directory not found at ${pluginPath}`);
    return plugins;
  }

  // 1) load top-level plugin files (root)
  const topEntries = await fs.promises.readdir(pluginPath, { withFileTypes: true });
  const topFiles = topEntries
    .filter(e => e.isFile() && e.name.endsWith('.js'))
    .map(e => e.name)
    .sort();

  for (const file of topFiles) {
    const fullPath = path.join(pluginPath, file);
    await reloadPlugin(fullPath);
  }

  // 2) determine category order and load
  const orderedCategories = await determineCategoryOrder();

  for (const category of orderedCategories) {
    const categoryPath = path.join(pluginPath, category);
    try {
      const entries = await fs.promises.readdir(categoryPath, { withFileTypes: true });
      const files = entries
        .filter(e => e.isFile() && e.name.endsWith('.js'))
        .map(e => e.name)
        .sort();
      for (const file of files) {
        await reloadPlugin(path.join(categoryPath, file));
      }
    } catch (e) {
      console.warn(`[PLUGIN-LOADER] Could not load category ${category}:`, e);
    }
  }

  console.log(`[PLUGIN-LOADER] Initial load complete. Plugins: ${plugins.size}, Categories: ${[...categories.keys()].join(', ')}`);
  return plugins;
}

/**
 * Watch plugins folder for changes (hot-reload) with debounce
 */
export function watchPlugins() {
  console.log(`[PLUGIN-LOADER] Watching plugins directory: ${pluginPath}`);
  try {
    fs.watch(pluginPath, { recursive: true }, (eventType, filename) => {
      if (!filename || !filename.endsWith('.js')) return;
      // debounce per filename
      clearTimeout(debounceTimers.get(filename));
      const timer = setTimeout(async () => {
        const fullPath = path.join(pluginPath, filename);
        console.log(`[PLUGIN-LOADER] Detected change (${eventType}) -> ${filename}. Reloading...`);
        // attempt reload; if file removed, reloadPlugin will error; we still remove any registrations
        try {
          // if file removed, attempt to remove plugin registrations by scanning for filePath
          if (!fs.existsSync(fullPath)) {
            // find plugin(s) registered with this filePath and remove them
            for (const [k, plugin] of plugins.entries()) {
              if (plugin._filePath && path.resolve(plugin._filePath) === path.resolve(fullPath)) {
                removePluginRegistrations(plugin.name);
                console.log(`[PLUGIN-LOADER] Removed plugin registrations for deleted file: ${plugin.name}`);
              }
            }
          } else {
            await reloadPlugin(fullPath);
          }
        } catch (err) {
          console.error('[PLUGIN-LOADER] Hot-reload error:', err);
        } finally {
          debounceTimers.delete(filename);
        }
      }, 250);
      debounceTimers.set(filename, timer);
    });
  } catch (e) {
    console.error('[PLUGIN-LOADER] Failed to start watcher:', e);
  }
}