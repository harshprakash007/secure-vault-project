FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8
RUN rm -rf /usr/share/nginx/html/*
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
# The nginx image fills in STORAGE_ORIGIN at startup.
COPY security-headers.conf.template /etc/nginx/templates/snippets/security-headers.conf.template

# Any https address. Set the real one, for example https://ACCOUNT.r2.cloudflarestorage.com
ENV STORAGE_ORIGIN=https:

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
