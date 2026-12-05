FROM node:22-alpine
WORKDIR /app
COPY server.mjs ./
COPY public/ ./public/
ENV HOST=0.0.0.0 PORT=5000 NODE_ENV=production
EXPOSE 5000
USER node
CMD ["node", "server.mjs"]
