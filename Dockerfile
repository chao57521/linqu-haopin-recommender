FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .
RUN mkdir -p /app/data /app/public/uploads

EXPOSE 3000
CMD ["npm", "start"]
