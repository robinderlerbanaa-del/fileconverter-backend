FROM node:18-alpine

RUN apk add --no-cache \
    libreoffice \
    libreoffice-writer \
    libreoffice-impress \
    libreoffice-calc \
    fontconfig \
    ttf-liberation

WORKDIR /app
COPY package*.json ./
RUN npm install --production

COPY server.js .

EXPOSE 3000
CMD ["node", "server.js"]