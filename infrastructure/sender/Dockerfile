# Delivers Whispr's email to other services, and takes it only from the Whispr server.
FROM alpine:3.23
RUN apk add --no-cache postfix ca-certificates sed
COPY start.sh /start.sh
VOLUME /var/spool/postfix
CMD ["sh", "/start.sh"]
