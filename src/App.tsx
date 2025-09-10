

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { MapContainer, TileLayer, FeatureGroup, useMap } from 'react-leaflet';
import { EditControl } from 'react-leaflet-draw';
import { XMLParser, XMLBuilder } from 'fast-xml-parser';
import L from 'leaflet';
import 'leaflet-draw';
import './App.css';

// Helper to generate unique IDs for new elements
let idCounter = 0;
const generateUniqueId = (prefix: string) => `${prefix}.NEW.${Date.now()}.${idCounter++}`;

const redIcon = new L.Icon({
    iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-red.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/0.7.7/images/marker-shadow.png',
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34],
    shadowSize: [41, 41]
});

// Type definitions
interface S100Point { 'S100:Point': { 'gml:pos': string; 'gml:id': string }; }
interface Geometry { 'S100:pointProperty'?: S100Point; 'S100:curveProperty'?: any; }
interface BaseElement { 'gml:id': string; geometry: Geometry; [key: string]: any; }
interface Waypoint extends BaseElement { routeWaypointID: number; }
interface ActionPoint extends BaseElement { routeActionPointID: number; }
interface WaypointLeg extends BaseElement {}
interface S421Data { 'S421:Dataset': { member: any[]; imember: any[]; [key: string]: any; }; }

// Helper to safely get array
const asArray = (value: any) => (Array.isArray(value) ? value : value ? [value] : []);

const findMemberById = (data: S421Data | null, id: string): { member: any, key: string } | null => {
    if (!data) return null;
    const allMembers = asArray(data['S421:Dataset'].member);
    for (const member of allMembers) {
        const key = Object.keys(member)[0];
        if (member[key] && member[key]['gml:id'] === id) {
            return { member, key };
        }
    }
    return null;
};

const findElementInMember = (member: any, key: string) => member[key];

const MapUpdater = ({ bounds }: { bounds: L.LatLngBounds | null }) => {
    const map = useMap();
    useEffect(() => {
        if (bounds && bounds.isValid()) {
            map.fitBounds(bounds);
        }
    }, [bounds, map]);
    return null;
};

function App() {
    const [s421Data, setS421Data] = useState<S421Data | null>(null);
    const [drawType, setDrawType] = useState('Waypoint'); // Waypoint or ActionPoint
    const featureGroupRef = useRef<L.FeatureGroup>(null);
    const [layerIdToGmlId, setLayerIdToGmlId] = useState<Record<number, string>>({});

    const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (e) => {
                const xmlData = e.target?.result as string;
                const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", textNodeName: "_text", parseTagValue: false });
                const jsonObj = parser.parse(xmlData);
                setS421Data(jsonObj);
                idCounter = 0; // Reset counter on new file
            };
            reader.readAsText(file);
        }
    };

    const handleExport = () => {
        if (s421Data) {
            const builder = new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: "", format: true });
            const xmlContent = builder.build(s421Data);
            const blob = new Blob([xmlContent], { type: 'application/xml' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = 'edited_route.xml';
            a.click();
            URL.revokeObjectURL(a.href);
        }
    };

    const _onCreated = (e: any) => {
        const { layerType, layer } = e;
        if (layerType === 'marker' && drawType === 'ActionPoint') {
            layer.setIcon(redIcon);
        }
        const newGmlId = generateUniqueId(layerType === 'marker' ? (drawType === 'Waypoint' ? 'RTE.WPT' : 'RTE.APT') : 'RTE.WPT.LEG');
        const leafletId = layer._leaflet_id;

        setS421Data(prevData => {
            const newData = JSON.parse(JSON.stringify(prevData || { 'S421:Dataset': { member: [], imember: [] } }));
            let newElement;

            if (layerType === 'marker') {
                const { lat, lng } = layer.getLatLng();
                const pointId = generateUniqueId('PT');
                const common = {
                    'gml:id': newGmlId,
                    geometry: { 'S100:pointProperty': { 'S100:Point': { 'gml:id': pointId, 'gml:pos': `${lat.toFixed(6)} ${lng.toFixed(6)}` } } }
                };
                if (drawType === 'Waypoint') {
                    newElement = { 'S421:RouteWaypoint': { ...common, routeWaypointID: idCounter } };
                } else { // ActionPoint
                    newElement = { 'S421:RouteActionPoint': { ...common, routeActionPointID: idCounter } };
                }
            } else if (layerType === 'polyline') {
                const latlngs = (layer.getLatLngs() as any[]).flat(Infinity).map((p: L.LatLng) => `${p.lat.toFixed(6)} ${p.lng.toFixed(6)}`);
                const curveId = generateUniqueId('CV');
                newElement = {
                    'S421:RouteWaypointLeg': {
                        'gml:id': newGmlId,
                        geometry: {
                            'S100:curveProperty': {
                                'S100:Curve': {
                                    'gml:id': curveId,
                                    'gml:segments': { 'gml:LineStringSegment': { 'gml:pos': latlngs } }
                                }
                            }
                        }
                    }
                };
            }

            if (newElement) {
                newData['S421:Dataset'].member.push(newElement);
            }
            return newData;
        });
        setLayerIdToGmlId(prev => ({ ...prev, [leafletId]: newGmlId }));
    };

    const _onEdited = (e: any) => {
        const { layers } = e;
        setS421Data(prevData => {
            if (!prevData) return null;
            const newData = JSON.parse(JSON.stringify(prevData));

            layers.eachLayer((layer: any) => {
                const leafletId = layer._leaflet_id;
                const gmlId = layerIdToGmlId[leafletId];
                if (!gmlId) return;

                const found = findMemberById(newData, gmlId);
                if (!found) return;
                const element = findElementInMember(found.member, found.key);

                if (layer instanceof L.Marker) {
                    const { lat, lng } = layer.getLatLng();
                    element.geometry['S100:pointProperty']['S100:Point']['gml:pos'] = `${lat.toFixed(6)} ${lng.toFixed(6)}`;
                } else if (layer instanceof L.Polyline) {
                    const latlngs = (layer.getLatLngs() as any[]).flat(Infinity).map((p: L.LatLng) => `${p.lat.toFixed(6)} ${p.lng.toFixed(6)}`);
                    element.geometry['S100:curveProperty']['S100:Curve']['gml:segments']['gml:LineStringSegment']['gml:pos'] = latlngs;
                }
            });
            return newData;
        });
    };

    const _onDeleted = (e: any) => {
        const { layers } = e;
        const deletedGmlIds = new Set<string>();
        layers.eachLayer((layer: any) => {
            const leafletId = layer._leaflet_id;
            const gmlId = layerIdToGmlId[leafletId];
            if (gmlId) {
                deletedGmlIds.add(gmlId);
            }
        });

        setS421Data(prevData => {
            if (!prevData) return null;
            const newData = JSON.parse(JSON.stringify(prevData));
            newData['S421:Dataset'].member = asArray(newData['S421:Dataset'].member).filter(member => {
                const key = Object.keys(member)[0];
                const gmlId = member[key]?.['gml:id'];
                return !deletedGmlIds.has(gmlId);
            });
            return newData;
        });
    };

    const { waypoints, actionPoints, legs, bounds } = useMemo(() => {
        if (!s421Data) return { waypoints: [], actionPoints: [], legs: [], bounds: null };
        const members = asArray(s421Data['S421:Dataset'].member);
        const wps = members.map(m => m['S421:RouteWaypoint']).filter(Boolean) as Waypoint[];
        const aps = members.map(m => m['S421:RouteActionPoint']).filter(Boolean) as ActionPoint[];
        const lgs = members.map(m => m['S421:RouteWaypointLeg']).filter(Boolean) as WaypointLeg[];
        
        const allPoints = [...wps, ...aps].map(p => {
            const [lat, lon] = (p.geometry['S100:pointProperty']?.['S100:Point']?.['gml:pos'] || '0 0').split(' ').map(Number);
            return [lat, lon] as [number, number];
        }).filter(p => p[0] !== 0 && p[1] !== 0);

        const b = allPoints.length > 0 ? L.latLngBounds(allPoints) : null;

        return { waypoints: wps, actionPoints: aps, legs: lgs, bounds: b };
    }, [s421Data]);

    useEffect(() => {
        if (!featureGroupRef.current) return;
        const fg = featureGroupRef.current;
        fg.clearLayers();
        const newLayerIdMap: Record<number, string> = {};

        waypoints.forEach(p => {
            const [lat, lon] = (p.geometry['S100:pointProperty']?.['S100:Point']?.['gml:pos'] || '0 0').split(' ').map(Number);
            const marker = L.marker([lat, lon]).bindPopup(`<p>${p['gml:id']}</p>`);
            fg.addLayer(marker);
            newLayerIdMap[(marker as any)._leaflet_id] = p['gml:id'];
        });

        actionPoints.forEach(p => {
            const [lat, lon] = (p.geometry['S100:pointProperty']?.['S100:Point']?.['gml:pos'] || '0 0').split(' ').map(Number);
            const marker = L.marker([lat, lon], { icon: redIcon }).bindPopup(`<p>${p['gml:id']}</p>`);
            fg.addLayer(marker);
            newLayerIdMap[(marker as any)._leaflet_id] = p['gml:id'];
        });

        legs.forEach(leg => {
            const posList = asArray(leg.geometry?.['S100:curveProperty']?.['S100:Curve']?.['gml:segments']?.['gml:LineStringSegment']?.['gml:pos']);
            if (posList.length < 2) return;
            const positions = posList.map((p: string) => p.split(' ').map(Number) as [number, number]);
            const polyline = L.polyline(positions, { color: 'green' });
            fg.addLayer(polyline);
            newLayerIdMap[(polyline as any)._leaflet_id] = leg['gml:id'];
        });

        setLayerIdToGmlId(newLayerIdMap);
    }, [waypoints, actionPoints, legs]);

    return (
        <div className="app-container">
            <div className="controls">
                <label>Load S421 XML:</label>
                <input type="file" accept=".xml" onChange={handleFileChange} />
                <div className="draw-controls">
                    <label>Draw Type:</label>
                    <select value={drawType} onChange={e => setDrawType(e.target.value)}>
                        <option value="Waypoint">Waypoint</option>
                        <option value="ActionPoint">Action Point</option>
                    </select>
                </div>
                <button onClick={handleExport} disabled={!s421Data}>Export to XML</button>
            </div>
            <MapContainer center={[51.505, -0.09]} zoom={4} className="map-container">
                <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                <FeatureGroup ref={featureGroupRef}>
                    <EditControl
                        position="topright"
                        onCreated={_onCreated}
                        onEdited={_onEdited}
                        onDeleted={_onDeleted}
                        draw={{
                            rectangle: false, circle: false, circlemarker: false, polygon: false
                        }}
                    />
                </FeatureGroup>
                <MapUpdater bounds={bounds} />
            </MapContainer>
        </div>
    );
}

export default App;

