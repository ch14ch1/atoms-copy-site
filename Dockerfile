FROM node:22-alpine
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3100
ENV ATOMS_COPY_DATA_DIR=/app/.data

COPY .output ./.output
RUN mkdir -p /app/.data

EXPOSE 3100
CMD ["node", ".output/server/index.mjs"]
