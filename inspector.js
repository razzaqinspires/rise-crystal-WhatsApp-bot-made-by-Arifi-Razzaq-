// inspector.js
import { proto } from '@whiskeysockets/baileys';
import util from 'util';
import fs from 'fs';

try {
  console.log('[DIAGNOSTIC] Memulai inspeksi objek proto...');
  
  const protoStructure = util.inspect(proto, { 
    showHidden: false, 
    depth: 10, // Increased depth for nested structures
    colors: false 
  });

  const outputFilename = 'proto_structure.txt';
  fs.writeFileSync(outputFilename, protoStructure, 'utf8');

  console.log(`[DIAGNOSTIC] SUKSES. Struktur objek proto telah ditulis ke file: ${outputFilename}`);
  
} catch (error) {
  console.error('[DIAGNOSTIC] GAGAL. Terjadi kesalahan selama inspeksi:', error);
}
