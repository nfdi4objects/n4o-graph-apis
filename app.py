import json
import sys
import os
from flask import Flask, render_template, request, make_response, send_from_directory
from waitress import serve
from argparse import ArgumentParser, BooleanOptionalAction
import mimeparse
import traceback
from rdflib import URIRef
from datetime import datetime
import urllib
import requests

from lib import SparqlProxy, ApiError, Config, enable_proxy
import logging
logger = logging.getLogger(__name__)

def file_info(path, name):
    """Return basic file metadata for a file in a directory."""
    stat = os.stat(os.path.join(path, name))
    return {
        "name": name,
        "time": datetime.fromtimestamp(stat.st_mtime),
        "size": stat.st_size
    }


def jsonify(data, status=200, indent=3, sort_keys=False):
    """Create a JSON response with standard API headers."""
    response = make_response(json.dumps(
        data, indent=indent, sort_keys=sort_keys))
    response.headers['Content-Type'] = 'application/json; charset=utf-8'
    response.headers['mimetype'] = 'application/json'
    response.headers['Access-Control-Allow-Origin'] = '*'
    response.status_code = status
    return response


app = Flask(__name__)


def render(template, **vars):
    """Render a template and derive a page title from its filename."""
    # TODO: better title?
    subtitle = template.split(".")[0]
    config = app.config
    return render_template(template, subtitle=subtitle, **config, **vars)


@app.errorhandler(ApiError)
def handle_api_error(error):
    """Convert ApiError instances to JSON HTTP responses."""
    response = jsonify(error.to_dict())
    response.status_code = error.status
    return response


@app.errorhandler(Exception)
def handle_exception(error):
    """Fallback exception handler that wraps unknown errors as ApiError."""
    if app.config["debug"]:
        print(traceback.format_exc())
    if hasattr(error, 'message'):
        message = error.message
    else:
        message = str(error)
    return handle_api_error(ApiError(message))

DEMO_COLL_ID = 7
DEMO_COLL_LIMIT = 44
DEMO_SPARQL_CMDS = []

@app.route('/')
def index():
    """Render the landing page."""
    commands = json.dumps(list(DEMO_SPARQL_CMDS)) if DEMO_SPARQL_CMDS else "[]"
    return render('index.html', coll_id=DEMO_COLL_ID, coll_limit=DEMO_COLL_LIMIT, sparql_cmds=commands)


@app.route('/license')
def license():
    """Render the project license page."""
    return render('license.html')


@app.context_processor
def utility_processor():
    """Expose helpers for template rendering."""
    return dict(URIRef=URIRef)


rdf_formats = {
    'application/x-turtle': 'turtle',
    'text/turtle': 'turtle',
    'application/rdf+xml': 'xml',
    'application/trix': 'trix',
    'application/n-quads': 'nquads',
    'application/n-triples': 'nt',
    'text/n-triples': 'nt',
    'text/rdf+nt': 'nt',
    'application/n3': 'n3',
    'text/n3': 'n3',
    'text/rdf+n3': 'n3'
}

@app.route('/collection_js/<int:id>')
def collection_js(id):
    """Get collection metadata as JSON from the importer service."""
    return requests.get(f"http://importer:5020/collection/{id}").json()

@app.route('/collection', defaults={'id': None, 'path': None})
@app.route('/collection/', defaults={'id': None, 'path': None})
@app.route('/collection/<int:id>', defaults={'path': None})
@app.route('/collection/<int:id>/', defaults={'path': ""})
@app.route('/collection/<int:id>/<path:path>')
def collection(id, path):
    """Render collection pages, stage files, or serialized RDF for a collection."""
    if not id:
        # TODO: server RDF as well
        return render('collections.html')

    format = request.args.get("format")
    html_wanted = "html" in request.headers["Accept"] or format == "html"

    # TODO: make stage optional
    stage_base = app.config.get("stage")
    stage_path = os.path.join(stage_base, 'collection',
                              str(id)) if stage_base else None
    if path is not None:
        if stage_base:
            if path == "":
                files = map(lambda f: file_info(stage_path, f),
                            os.listdir(stage_path))
                return render('import.html', files=files, id=id)
            else:
                return send_from_directory(stage_path, path)
        # TODO: more beautiful message
        return "Not found!"

    base = app.config.get("uri_base")
    uri = f"{base}collection/{id}"
    graph = app.config["sparql-proxy"].request(f"DESCRIBE <{uri}>",
                                               {"named-graph-uri": f"{base}collection/"})

    if html_wanted:
        if len(graph) > 0:
            stage = "./" + \
                str(id) + "/" if stage_path and os.path.isdir(stage_path) else None
            return render('collection.html', uri=uri, graph=graph, stage=stage)
        else:
            return render('collection.html', uri=uri, graph=None), 404
    else:
        mimetype = "text/plain"
        if format in set(rdf_formats.values()):
            mimetype = [
                type for type in rdf_formats if rdf_formats[type] == format][0]
        else:
            accept = request.headers.get("Accept")
            types = list(rdf_formats.keys())
            mimetype = mimeparse.best_match(types, accept)
            if mimetype in rdf_formats:
                format = rdf_formats[mimetype]
            else:
                format = "turtle"
                mimetype = "text/turtle"

        response = make_response("Not found", 404)
        response.mimetype = "text/plain"
        if len(graph) > 0:
            # TODO: add known namespaces for pretty Turtle
            response = make_response(graph.serialize(format=format), 200)
            response.mimetype = mimetype
        return response


@app.route('/terminology')
@app.route('/terminology/')
def terminology():
    """Render the terminology overview page."""
    # TODO: server RDF as well
    return render('terminologies.html')


@app.route('/mappings')
@app.route('/mappings/')
def mappings():
    """Render the mappings page."""
    return render('mappings.html')


@app.route('/reports')
@app.route('/reports/')
def reports():
    """Render reports and expose urllib helpers to templates."""
    return render('reports.html', urllib=urllib)


@app.route('/api/sparql', methods=('GET', 'POST'))
def sparql_api():
    """Proxy SPARQL API requests to the configured endpoint."""
    return app.config["sparql-proxy"].proxyRequest(request)


@app.route('/sparql')
def sparql_form():
    """Render the SPARQL query form."""
    return render('sparql.html', **config)


@app.route('/tools')
def tools():
    """Render the tools page."""
    return render('tools.html')


def quit(msg):
    """Print an error message and terminate the process."""
    print(msg, file=sys.stderr)
    sys.exit(1)


def init(**config):
    """Initialize app config, SPARQL proxy, and optional tool proxies."""
    for key in config.keys():
        app.config[key] = config[key]

    endpoint = config["sparql"]
    app.config["sparql-proxy"] = SparqlProxy(endpoint, config["debug"])

    stage = config.get("stage")
    if stage and not os.path.isdir(stage):
        quit(f"Stage directory {stage} is not available!")

    if "tools" in config:
        for tool in config["tools"]:
            if "proxy" in tool and "path" in tool:
                enable_proxy(app, tool["proxy"], tool["path"])


if __name__ == '__main__':
    logging.basicConfig(filename='app.log', level=logging.INFO)
    logger.info('Started')
    parser = ArgumentParser()
    parser.add_argument('-p', '--port', type=int,
                        default=8000, help="Server port")
    parser.add_argument(
        '-w', '--wsgi', action=BooleanOptionalAction, help="Use WSGI server")
    parser.add_argument('-c', '--config', type=str,
                        default="config.yaml", help="Config file")
    parser.add_argument('-d', '--debug', action=BooleanOptionalAction)
    args = parser.parse_args()

    try:
        config = Config(args.config, args.debug)
        if demos := config.data.get('demo',[]):
            dget = lambda key, default=None: demos[0].get(key, default)
            DEMO_COLL_ID = dget('coll_id', 7)
            DEMO_COLL_LIMIT = dget('coll_limit', 25)
            DEMO_SPARQL_CMDS = [ open(x).read() for x in dget('sparql_files', []) if os.path.isfile(x) ]
            logger.info(f"Demo collection ID: {DEMO_COLL_ID}, limit: {DEMO_COLL_LIMIT}, SPARQL files: {DEMO_SPARQL_CMDS}")
    except Exception as err:
        quit(str(err))

    init(**config)

    if args.wsgi:
        print(f"Starting WSGI server at http://localhost:{args.port}/")
        serve(app, host="0.0.0.0", port=args.port, threads=8)
    else:
        app.run(host="0.0.0.0", port=args.port, debug=config["debug"])
    logger.info('Finished')   
    