/**
 * Holds some test data for grpah visualization
 */
export const test_data = {
  "nodes": [
    { "id": "Myriel" },
    { "id": "Napoleon" },
    { "id": "Mlle.Baptistine" },
    { "id": "Mme.Magloire" },
    { "id": "CountessdeLo" },
    { "id": "Geborand" },
    { "id": "Champtercier" },
    { "id": "Cravatte" },
    { "id": "Count" },
    { "id": "OldMan" }
  ],
  "links": [
    { "source": "Napoleon", "target": "Myriel", "value": 1 },
    { "source": "Mlle.Baptistine", "target": "Myriel", "value": 8 },
    { "source": "Mme.Magloire", "target": "Myriel", "value": 10 },
    { "source": "CountessdeLo", "target": "Myriel", "value": 6 },
    { "source": "Geborand", "target": "Myriel", "value": 1 },
    { "source": "Champtercier", "target": "Myriel", "value": 1 },
    { "source": "Cravatte", "target": "Myriel", "value": 1 },
    { "source": "Count", "target": "Myriel", "value": 2 },
    { "source": "OldMan", "target": "Myriel", "value": "1" }
  ]
}

/**
 * Provides an URL for getting network data (JSON)
 * @returns URL string
 */
export function test_url() {
  return "https://raw.githubusercontent.com/holtzy/D3-graph-gallery/master/DATA/data_network.json" ;
}


const sample_query = n => `PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX coll: <https://graph.nfdi4objects.net/collection/>
PREFIX crm: <http://www.cidoc-crm.org/cidoc-crm/> 
PREFIX n4o: <http://graph.nfdi4objects.net/id/> 

SELECT ?mmo ?page 
  (GROUP_CONCAT(DISTINCT ?id; SEPARATOR="||") AS ?ids)
  (GROUP_CONCAT(DISTINCT ?lbl; SEPARATOR="||") AS ?lbls)
FROM coll:${n} WHERE {
  ?mmo rdf:type crm:E22_Man-Made_Object;
     crm:P1_is_identified_by ?lbl;
     crm:P67i_is_referred_to_by ?page ;
     crm:P48_has_preferred_identifier ?id;
} GROUP BY ?mmo ?ids ?lbls ?page ORDER BY ?mmo`

const sparql_s = body => fetch('/api/sparql', {method: "POST", body, headers: { "Content-Type": "application/sparql-query" }})
  .then(res => res.json())


function make_items(items) {
  const nodes = new Map();
  items.forEach( function (item) {
    let id = item.mmo.value;
    if ( !nodes.has(id)) {
      nodes.set(id,new Map());
    }
    let obj = nodes.get(id);
    obj.set("labels",item.lbls.value.split("||"));
    obj.set("page",item.page.value);
    obj.set("local_ids",item.ids.value);
    obj.set("n4o_id",id);
  });
  const data = [...nodes]
  console.log(data)
  return data;
}


/**
 * Create an SVG inside a container selected with D3 (expects a D3 instance or selection exposing select()).
 *
 * @param {object} d3 - D3 service/selection (e.g., the d3 import or a selection exposing select()).
 * @param {object} [args={}] - optional layout args with the following shape:
 *                            { width: number, height: number, margin: { top: number, right: number, bottom: number, left: number } }.
 *                            - width: total desired width (pixels)
 *                            - height: total desired height (pixels)
 *                            - margin: object with top/right/bottom/left margins applied to the inner drawing area
 * @returns {object} - D3 selection for the created <g> group inside the appended SVG (useful for further drawing).
 */
export function createSvg(d3, id, data, args = {}) {
  let margin = args.margin || { top: 10, right: 30, bottom: 30, left: 40 }
  let wt = (args.width || 800) - margin.left - margin.right;
  let ht = (args.height || 800) - margin.top - margin.bottom;

  sparql_s(sample_query(2)).then(json => {
    make_items(json?.results?.bindings || []);
  });
  
  const svg = d3.select(`#${id}`)
    .append("svg")
    .attr("width", wt + margin.left + margin.right)
    .attr("height", ht + margin.top + margin.bottom)

    .append("g")
    .attr("transform", `translate(${margin.left}, ${margin.top})`);
  
  // Initialize the links
  const link = svg
    .selectAll("line")
    .data(data.links)
    .join("line")
    .style("stroke", "#aaa")

  // Initialize the nodes
  const node = svg
    .selectAll("circle")
    .data(data.nodes)
    .join("circle")
    .attr("r", 25)
    .style("fill", "#69b3a2")


  // Let's list the force we wanna apply on the network
  const simulation = d3.forceSimulation(data.nodes)                 // Force algorithm is applied to data.nodes
    .force("link", d3.forceLink()                               // This force provides links between nodes
      .id(function (d) { return d.id; })                     // This provide  the id of a node
      .links(data.links)                                    // and this the list of links
    )
    .force("charge", d3.forceManyBody().strength(-400))         // This adds repulsion between nodes. Play with the -400 for the repulsion strength
    .force("center", d3.forceCenter(wt / 3, ht / 3))     // This force attracts nodes to the center of the svg area
    .on("end", ticked);

  // This function is run at each iteration of the force algorithm, updating the nodes position.
  function ticked() {
    link
      .attr("x1", function (d) { return d.source.x; })
      .attr("y1", function (d) { return d.source.y; })
      .attr("x2", function (d) { return d.target.x; })
      .attr("y2", function (d) { return d.target.y; });

    node
      .attr("cx", function (d) { return d.x; })
      .attr("cy", function (d) { return d.y; });
  };
  return svg;
}

