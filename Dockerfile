# GeopolMe en conteneur : l'interface est compilée, puis le serveur tourne en production avec un utilisateur sans droits.
# Les clés et les recherches vivent dans /data, un dossier de l'ordinateur monté au lancement : jamais dans l'image.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    GEOPOLME_HOME=/data \
    GEOPOLME_BIND=0.0.0.0 \
    PORT=5199
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json tsconfig.json ./
COPY server ./server
COPY shared ./shared
COPY demo ./demo
USER node
EXPOSE 5199
CMD ["node_modules/.bin/tsx", "server/index.ts"]
