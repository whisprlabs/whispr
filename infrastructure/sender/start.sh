set -eu
: "${SENDER_NAME:?}" "${MAIL_DOMAIN:?}" "${WHISPR_ADDRESS:?}" "${LISTEN:?}"

# Received headers would show the private addresses of both servers.
echo '/^Received:/ IGNORE' >/etc/postfix/headers
postconf -e \
  compatibility_level=3.6 \
  "myhostname=$SENDER_NAME" \
  mydestination= \
  alias_maps= \
  "local_transport=error:no mailboxes here" \
  "mynetworks=$WHISPR_ADDRESS" \
  "smtpd_relay_restrictions=permit_mynetworks,reject" \
  "smtpd_client_restrictions=permit_mynetworks,reject" \
  "smtpd_sender_restrictions=check_sender_access inline:{$MAIL_DOMAIN=OK},reject" \
  message_size_limit=36700160 \
  inet_interfaces=all \
  inet_protocols=ipv4 \
  smtp_tls_security_level=may \
  smtp_tls_CApath=/etc/ssl/certs \
  smtp_header_checks=regexp:/etc/postfix/headers \
  maillog_file=/dev/stdout
postconf -MX smtp/inet
postconf -Me "$LISTEN:2525/inet=$LISTEN:2525 inet n - n - - smtpd"
postfix check
# Who writes to whom stays out of the logs.
postfix start-fg | sed -u 's/[^<> =,]*@/...@/g'
