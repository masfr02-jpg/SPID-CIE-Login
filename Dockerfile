FROM httpd:2.4-alpine
# Copy static website files into the default Apache public folder
COPY ./login/ /usr/local/apache2/htdocs/login/
EXPOSE 80
