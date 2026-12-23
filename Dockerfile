FROM python:3.12-slim
WORKDIR /app
COPY server/ ./server/
ENV PORT=8787
EXPOSE 8787
CMD ["python3", "server/sim_daemon.py", "--interval", "1.5", "--persist-ticks", "2", "--max-open", "8"]
