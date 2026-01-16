# --- Stage 1: Build Stage ---
# Menggunakan base image Node.js versi 20 yang ramping sebagai fondasi.
FROM node:20-slim AS builder

# Menetapkan direktori kerja di dalam container.
WORKDIR /app

# Menyalin package.json dan package-lock.json terlebih dahulu.
# Ini memanfaatkan mekanisme caching Docker. Dependensi hanya akan diinstal ulang jika file-file ini berubah.
COPY package*.json ./

# Menjalankan instalasi dependensi yang bersih untuk produksi.
RUN npm ci --omit=dev

# Menyalin sisa kode sumber aplikasi.
COPY . .

# --- Stage 2: Production Stage ---
# Memulai dari base image yang bersih untuk hasil yang lebih kecil dan aman.
FROM node:20-slim

WORKDIR /app

# Menyalin dependensi yang sudah terinstal dari build stage.
COPY --from=builder /app/node_modules ./node_modules
# Menyalin kode aplikasi dari build stage.
COPY --from=builder /app .

# Perintah definitif untuk menjalankan aplikasi saat container dimulai.
CMD ["node", "main.js"]
