const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const PADDING = 30;
const TYPE_COLORS = [
    "#2563eb", "#059669", "#dc2626", "#7c3aed", "#ea580c",
    "#0f766e", "#db2777", "#4f46e5", "#65a30d", "#0891b2"
];

let graphApp = null;

const sparql_prefixes = `
PREFIX crm: <http://www.cidoc-crm.org/cidoc-crm/>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> 
PREFIX coll: <https://graph.nfdi4objects.net/collection/>
PREFIX n4oc: <https://graph.nfdi4objects.net/id/>`;
/**
 * Extracts the short label from a URI by taking the last part after '/' or '#'
 * @param {string} value - The URI or value to extract the label from
 * @returns {string} The short label, or empty string if value is falsy
 * @example shortLabel('http://example.com/resource#id') // returns 'id'
 */
function shortLabel(value) {
    if (!value) return "";
    const parts = value.split(/[\/#]/);
    return parts[parts.length - 1] || value;
}

/**
 * Escapes HTML special characters to prevent XSS attacks
 * @param {*} value - The value to escape (will be converted to string)
 * @returns {string} The HTML-escaped string
 * @example escapeHtml('<script>alert("xss")</script>') // returns '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'
 */
function escapeHtml(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}

/**
 * Creates a SPARQL query to retrieve subject-predicate-object triples for a specific type
 * @param {number} coll_index - The collection index to query
 * @param {string} type_url - The RDF type URL to filter by
 * @param {number|null} limit - Optional limit on number of results (minimum 1)
 * @returns {string} A SPARQL SELECT query string
 */
function create_spo_query(coll_index, type_url, limit = null) {
    const limit_str = limit ? " LIMIT " + Math.max(1, parseInt(limit)) : "";
    return `${sparql_prefixes} SELECT * FROM coll:${coll_index} {?s ?p ?o; rdf:type ${type_url} .}${limit_str}`;
}

/**
 * Sends a SPARQL query to the API endpoint and returns the bindings
 * @async
 * @param {string} query - The SPARQL query to execute
 * @returns {Promise<Array>} Array of result bindings from the query, or empty array on error
 */
async function request_spo(query) {
    const f_param = { method: "GET", headers: { "Content-Type": "application/sparql-query" } };
    const response = await fetch("/api/sparql?query=" + encodeURIComponent(query), f_param);
    if (response.ok) {
        const data = await response.json();
        return data?.results?.bindings || [];
    }
    return [];
}

function readTextFile(file) {
    var rawFile = new XMLHttpRequest(); // XMLHttpRequest (often abbreviated as XHR) is a browser object accessible in JavaScript that provides data in XML, JSON, but also HTML format, or even a simple text using HTTP requests.
    rawFile.open("GET", file, false); // Open with method GET the file with the link file ,  false (synchronous)
    rawFile.onreadystatechange = function ()
    {
        if(rawFile.readyState === 4) // readyState = 4: request finished and response is ready
        {
            if(rawFile.status === 200) // Status 200: "OK"
            {
                var allText = rawFile.responseText; // Returns the response data as a string
                console.log(allText); // Display text in the console
            }
        }
    }
    rawFile.send(null); // Sends the request to the server Used for GET requests with param null
}

let cyto_style = [
    {
        selector: "node",
        style: {
            "background-color": "data(color)",
            "label": "data(label)",
            "color": "#111",
            "font-size": 10,
            "text-wrap": "wrap",
            "text-max-width": 120,
            "text-valign": "center",
            "text-halign": "center",
            "width": 64,
            "height": 32,
            "border-width": 1,
            "border-color": "#ffffff"
        }
    },
    {
        selector: "edge",
        style: {
            "width": 2,
            "line-color": "#0f5dc9",
            "target-arrow-color": "#0f5dc9",
            "target-arrow-shape": "triangle",
            "curve-style": "bezier",
            "label": "data(label)",
            "font-size": 9,
            "color": "#334155"
        }
    },
    {
        selector: ".faded",
        style: {
            "opacity": 0.15
        }
    },
    {
        selector: ".highlighted",
        style: {
            "opacity": 1,
            "border-width": 3,
            "border-color": "#111827",
            "line-color": "#111827",
            "target-arrow-color": "#111827"
        }
    }
];



/**
 * N4OGraph is a class for visualizing RDF knowledge graphs using Cytoscape
 * It manages graph data, filtering, highlighting, and user interactions
 */
class N4OGraph {
    /**
     * Creates an N4OGraph instance
     * @param {Object} options - Configuration options
     * @param {string} options.containerId - ID of the HTML element to contain the graph (default: "cy")
     * @param {Array} options.style - Cytoscape style configuration (default: cyto_style)
     * @param {number} options.coll_id - Collection ID to load data from (default: 8)
     */
    constructor({ containerId = "cy", style = cyto_style } = {}) {
        this.rawNodes = [];
        this.rawEdges = [];
        this.colorByType = new Map();
        this.listeners = [];

        this.cyto = cytoscape({
            container: document.getElementById(containerId),
            elements: [],
            style,
            layout: { name: "cose", animate: true, fit: true, padding: PADDING }
        });

        this.bindGraphEvents();
        this.bindUiEvents();
    }

    /**
     * Cleans up the graph instance by removing all event listeners and destroying Cytoscape
     */
    destroy() {
        this.listeners.forEach(off => off());
        this.listeners = [];
        this.cyto.destroy();
    }

    /**
     * Creates a debounced version of a function that delays execution until after the specified delay
     * @param {Function} fn - The function to debounce
     * @param {number} delay - Delay in milliseconds (default: 150)
     * @returns {Function} A debounced version of the function
     */
    debounce(fn, delay = 150) {
        let timer;
        return (...args) => {
            clearTimeout(timer);
            timer = setTimeout(() => fn(...args), delay);
        };
    }

    /**
     * Returns a color for the given RDF type, assigning new colors cyclically from TYPE_COLORS
     * @param {string} typeValue - The RDF type URI
     * @returns {string} A hex color code assigned to this type
     */
    colorForType(typeValue) {
        if (!this.colorByType.has(typeValue)) {
            const index = this.colorByType.size % TYPE_COLORS.length;
            this.colorByType.set(typeValue, TYPE_COLORS[index]);
        }
        return this.colorByType.get(typeValue);
    }

    /**
     * Attaches event handlers for node, edge, and canvas tap events
     * Shows details and highlights relevant elements when tapped
     */
    bindGraphEvents() {
        this.cyto.on("tap", "node", (event) => {
            const node = event.target;
            this.showNodeDetails(node);
            this.highlightNeighborhood(node);
        });

        this.cyto.on("tap", "edge", (event) => {
            const edge = event.target;
            this.showEdgeDetails(edge);
            this.highlightEdge(edge);
        });

        this.cyto.on("tap", (event) => {
            if (event.target === this.cyto) {
                this.clearHighlight();
                const details = document.getElementById("details");
                if (details) details.innerHTML = '<span class="muted">Click on a node or edge.</span>';
            }
        });
    }

    /**
     * Attaches event listeners to UI filter controls (text, predicate, type edges, connected)
     * Text filter uses debounced input; others use immediate change handlers
     * All listeners are tracked for cleanup on destroy
     */
    bindUiEvents() {
        const textFilter = document.getElementById("textFilter");
        const predicateFilter = document.getElementById("predicateFilter");
        const hideTypeEdges = document.getElementById("hideTypeEdges");
        const onlyConnected = document.getElementById("onlyConnected");

        const onApplyNow = () => this.applyFilters();
        const onApplyDebounced = this.debounce(onApplyNow, 150);

        const bind = (el, event, handler) => {
            if (!el) return;
            el.addEventListener(event, handler);
            this.listeners.push(() => el.removeEventListener(event, handler));
        };

        bind(textFilter, "input", onApplyDebounced);
        bind(predicateFilter, "change", onApplyNow);
        bind(hideTypeEdges, "change", onApplyNow);
        bind(onlyConnected, "change", onApplyNow);
    }

    /**
     * Removes all highlight and fade styling from graph elements
     */
    clearHighlight() {
        this.cyto.elements().removeClass("faded highlighted");
    }

    /**
     * Highlights a node and its neighborhood (connected edges and adjacent nodes)
     * Fades all other elements for focus
     * @param {Object} node - Cytoscape node object to highlight
     */
    highlightNeighborhood(node) {
        this.cyto.elements().addClass("faded");
        node.removeClass("faded").addClass("highlighted");
        node.connectedEdges().removeClass("faded").addClass("highlighted");
        node.neighborhood().removeClass("faded").addClass("highlighted");
    }

    /**
     * Highlights an edge and its source/target nodes
     * Fades all other elements for focus
     * @param {Object} edge - Cytoscape edge object to highlight
     */
    highlightEdge(edge) {
        this.cyto.elements().addClass("faded");
        edge.removeClass("faded").addClass("highlighted");
        edge.source().removeClass("faded").addClass("highlighted");
        edge.target().removeClass("faded").addClass("highlighted");
    }

    /**
     * Displays detailed information about a node in the details panel
     * Shows label, URI, types, and edge count
     * @param {Object} node - Cytoscape node object
     */
    showNodeDetails(node) {
        const data = node.data();
        const types = Array.isArray(data.types) ? data.types : [];
        const url = escapeHtml(data.fullLabel || data.id);
        const html = `
    <div><strong>Nodes</strong></div>
    <div style="margin-top:8px;"><strong>Label:</strong><br>${escapeHtml(data.label || "")}</div>
    <div style="margin-top:8px;"><strong>URI:</strong><br><a href="${url}">${url}</a></div>
    <div style="margin-top:8px;"><strong>Types:</strong><br>
      ${types.length ? types.map(t => `<span class="badge">${escapeHtml(shortLabel(t))}</span>`).join("") : '<span class="muted">Keine erkannt</span>'}
    </div>
    <div style="margin-top:8px;"><strong>Edges:</strong> ${node.connectedEdges().length}</div>
  `;
        const details = document.getElementById("details");
        if (details) details.innerHTML = html;
    }

    /**
     * Displays detailed information about an edge in the details panel
     * Shows predicate, source, and target nodes
     * @param {Object} edge - Cytoscape edge object
     */
    showEdgeDetails(edge) {
        const data = edge.data();
        const html = `
    <div><strong>Kante</strong></div>
    <div style="margin-top:8px;"><strong>Praedikat:</strong><br>${escapeHtml(data.fullLabel || data.label)}</div>
    <div style="margin-top:8px;"><strong>Quelle:</strong><br>${escapeHtml(edge.source().data("fullLabel"))}</div>
    <div style="margin-top:8px;"><strong>Ziel:</strong><br>${escapeHtml(edge.target().data("fullLabel"))}</div>
  `;
        const details = document.getElementById("details");
        if (details) details.innerHTML = html;
    }

    /**
     * Updates the legend display with type-to-color mappings
     * Displays each RDF type with its assigned color
     */
    updateLegend() {
        const legend = document.getElementById("legend");
        if (!legend) return;
        const entries = [...this.colorByType.entries()];

        if (!entries.length) {
            legend.innerHTML = '<div class="hint">No type detected, yet.</div>';
            return;
        }

        legend.innerHTML = entries.map(([type, color]) => `
    <div class="legend-item">
      <span class="legend-color" style="background:${color}"></span>
      <span>${escapeHtml(shortLabel(type))}</span>
    </div>
  `).join("");
    }

    /**
     * Populates the predicate filter dropdown with unique predicates from the graph
     * Sorts predicates alphabetically
     */
    populatePredicateFilter() {
        const select = document.getElementById("predicateFilter");
        if (!select) return;

        const predicates = [...new Set(this.rawEdges.map(e => e.data.fullLabel))].sort();
        select.innerHTML = '<option value="">All praedicates</option>' +
            predicates.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(shortLabel(p))}</option>`).join("");
    }

    /**
     * Converts SPARQL result bindings into graph nodes and edges
     * Extracts types and assigns colors based on RDF type
     * @param {Array} bindings - SPARQL query result bindings (s, p, o triples)
     */
    buildGraphFromBindings(bindings) {
        const nodeMap = new Map();
        const edges = [];
        this.colorByType = new Map();

        for (const row of bindings) {
            const s = row.s?.value;
            const p = row.p?.value;
            const o = row.o?.value;
            if (!s || !p || !o) continue;

            if (!nodeMap.has(s)) {
                nodeMap.set(s, {
                    data: { id: s, label: shortLabel(s), fullLabel: s, types: [], color: "#64748b" }
                });
            }

            if (!nodeMap.has(o)) {
                nodeMap.set(o, {
                    data: { id: o, label: shortLabel(o), fullLabel: o, types: [], color: "#94a3b8" }
                });
            }

            if (p === RDF_TYPE) {
                const subjectNode = nodeMap.get(s);
                if (!subjectNode.data.types.includes(o)) subjectNode.data.types.push(o);
            }

            edges.push({
                data: {
                    id: `e-${edges.length}`,
                    source: s,
                    target: o,
                    label: shortLabel(p),
                    fullLabel: p,
                    isTypeEdge: p === RDF_TYPE ? "true" : "false"
                }
            });
        }

        for (const node of nodeMap.values()) {
            const primaryType = node.data.types[0];
            node.data.color = primaryType ? this.colorForType(primaryType) : "#ffffff";
        }

        this.rawNodes = [...nodeMap.values()];
        this.rawEdges = edges;
        this.populatePredicateFilter();
        this.updateLegend();
    }

    /**
     * Retrieves current filter values from UI controls
     * @returns {Object} Object with properties: text, predicate, hideTypeEdges, onlyConnected
     */
    getFilterValues() {
        const text = (document.getElementById("textFilter")?.value || "").trim().toLowerCase();
        const predicate = document.getElementById("predicateFilter")?.value || "";
        const hideTypeEdges = document.getElementById("hideTypeEdges")?.checked ?? true;
        const onlyConnected = document.getElementById("onlyConnected")?.checked ?? true;
        return { text, predicate, hideTypeEdges, onlyConnected };
    }

    /**
     * Applies current filter settings to the graph visualization
     * Filters nodes and edges based on text search, predicate, type edges, and connectivity
     * Updates the graph layout and status display
     */
    applyFilters() {
        const { text, predicate, hideTypeEdges, onlyConnected } = this.getFilterValues();

        let visibleEdges = this.rawEdges.filter(edge => {
            if (hideTypeEdges && edge.data.isTypeEdge === "true") return false;
            if (predicate && edge.data.fullLabel !== predicate) return false;

            if (text) {
                const source = edge.data.source.toLowerCase();
                const target = edge.data.target.toLowerCase();
                const label = edge.data.label.toLowerCase();
                const full = edge.data.fullLabel.toLowerCase();
                if (!(source.includes(text) || target.includes(text) || label.includes(text) || full.includes(text))) return false;
            }
            return true;
        });

        const connectedIds = new Set();
        visibleEdges.forEach(edge => {
            connectedIds.add(edge.data.source);
            connectedIds.add(edge.data.target);
        });

        let visibleNodes = this.rawNodes.filter(node => {
            const haystack = `${node.data.label} ${node.data.fullLabel} ${(node.data.types || []).join(" ")}`.toLowerCase();
            const matchesText = !text || haystack.includes(text) || connectedIds.has(node.data.id);
            if (!matchesText) return false;
            if (onlyConnected && !connectedIds.has(node.data.id)) return false;
            return true;
        });

        const visibleNodeIds = new Set(visibleNodes.map(n => n.data.id));
        visibleEdges = visibleEdges.filter(edge =>
            visibleNodeIds.has(edge.data.source) && visibleNodeIds.has(edge.data.target)
        );

        if (onlyConnected) {
            const connectedAgain = new Set();
            visibleEdges.forEach(edge => {
                connectedAgain.add(edge.data.source);
                connectedAgain.add(edge.data.target);
            });
            visibleNodes = visibleNodes.filter(node => connectedAgain.has(node.data.id));
        }

        this.cyto.elements().remove();
        this.cyto.add([...visibleNodes, ...visibleEdges]);
        this.cyto.layout({ name: "cose", animate: true, fit: true, padding: PADDING }).run();

        const status = document.getElementById("status");
        if (status) status.textContent = `${visibleNodes.length} nodes, ${visibleEdges.length} edges visible.`;
        this.clearHighlight();
    }

    /**
     * Loads graph data from SPARQL commands
     * Builds the graph and applies initial filters
     * Updates status display during loading
     * @async
     */
    async loadGraph(sparql_commands) {
        const status = document.getElementById("status");
        if (status)
            status.textContent = "Load data...";
        // Get bindings 
        const bindings = [];
        for (const cmd of sparql_commands) {
            const bnd = await request_spo(cmd);
            bindings.push(...bnd);
        }       
        // Process bindings
        this.buildGraphFromBindings(bindings);
        this.applyFilters();
        if (!bindings.length && status)
            status.textContent = "No results.";
    }
    /**
     * Resets the view by clearing all highlighting
     */
    resetView() {
        //this.cyto.fit(undefined, 30);
        //this.cyto.center();
        this.clearHighlight();
    }
}

/**
 * Fetches and displays collection information in the specified element
 * @param {string} item_id - HTML element ID to populate with collection info
 * @param {number} coll_id - Collection ID to fetch info for
 */
function showCollectionInfo(item_id, coll_id) {
    let item = document.getElementById(item_id);
    if (item) {
        fetch("/collection_js/" + coll_id)
            .then(response => response.json())
            .then(data => {
                item.innerHTML = `Sample Graph for collection "${data.name}"`;
            }).catch(error => {
                item.innerHTML = `Sample Graph for collection not found`;
                console.error('Error fetching collection data:', error);
            });
    }
}

/**
 * Initializes and displays a graph for the specified collection
 * Destroys any existing graph instance and creates a new one
 * @param {string} graph_id - HTML element ID to contain the graph
 * @param {string} coll_index - Collection ID to display
 * @param {string} coll_limit - Limit for sample triples
 */
function show_graph(graph_id, coll_index, sparql_files) {
    if (graphApp)
        graphApp.destroy();
    showCollectionInfo("graph_title", coll_index);
    graphApp = new N4OGraph({ containerId: graph_id, style: cyto_style });
    graphApp.loadGraph(sparql_files)
}



/**
 * Resets the view of the currently active graph instance
 */
function resetView() {
    if (graphApp)
        graphApp.resetView();
}