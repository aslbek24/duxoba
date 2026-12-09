# Duxoba bot — Docker obrazi (qo'shimcha kutubxona yo'q, faqat Node.js)
FROM node:20-alpine
ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    DATA_DIR=/data
WORKDIR /app
COPY package.json ./
COPY bot.js faq.json cats.json seed-products.json intro.mp4 ./
COPY webapp ./webapp
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1
CMD ["node", "bot.js"]
