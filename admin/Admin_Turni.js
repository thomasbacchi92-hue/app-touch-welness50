/* Admin_Turni.js - Motore Logico (Salvataggio Sicuro Firebase) */

const fbConfigTurni = { apiKey: "AIzaSyCrDuK7SWHdbzrJR-pNpxmRwGnZgV2Dd2Y", authDomain: "touch-welness-massage.firebaseapp.com", databaseURL: "https://touch-welness-massage-default-rtdb.europe-west1.firebasedatabase.app", projectId: "touch-welness-massage", storageBucket: "touch-welness-massage.firebasestorage.app" };
if (!firebase.apps.length) firebase.initializeApp(fbConfigTurni);

window.TurniLogic = {
    db: firebase.database().ref('MASTER_ADMIN_DB'),
    dataRef: firebase.database().ref('MASTER_ADMIN_DB/structures_data'),
    currentStructId: null,
    turniDate: new Date(),
    viewMode: 'week', 
    currentData: {},
    users: [],
    strDataCache: {},
    dailyStatus: {},
    dateKeys: [],
    orgSettings: { mat: 3, pom: 3 },

    init: async function() {
        this.currentStructId = localStorage.getItem('tw_admin_current_struct');
        if(!this.currentStructId) {
            document.getElementById('fullScreenLoader').innerHTML = "<h3 style='color:var(--red); text-transform:uppercase;'>Accesso Negato: Struttura non selezionata.</h3>";
            return;
        }

        this.turniDate = new Date(); 

        try {
            const usersSnap = await this.db.child('users').once('value');
            const allU = usersSnap.val() || {};
            this.users = Object.values(allU).filter(u => u && u.structureId === this.currentStructId && u.nick);

            const structSnap = await this.dataRef.child(this.currentStructId).once('value');
            this.strDataCache = structSnap.val() || {};

            if(this.strDataCache.settings && this.strDataCache.settings.organico_minimo) {
                this.orgSettings = this.strDataCache.settings.organico_minimo;
            }
            document.getElementById('minOrgMat').value = this.orgSettings.mat;
            document.getElementById('minOrgPom').value = this.orgSettings.pom;

            document.getElementById('fullScreenLoader').style.display = 'none';
            document.getElementById('workspaceArea').style.display = 'block';
            
            await this.loadPeriodData();
        } catch (error) {
            console.error("Errore di inizializzazione DB:", error);
            document.getElementById('fullScreenLoader').innerHTML = "<h3 style='color:var(--red);'>Errore di connessione. Ricarica la pagina.</h3>";
        }
    },

    showToast: function(m) { const t=document.getElementById("toastBlue"); t.innerText=m; t.classList.add('show'); setTimeout(()=>t.classList.remove('show'),3000); },

    setViewMode: function(mode) {
        this.viewMode = mode;
        const isWeek = mode === 'week';
        document.getElementById('btnViewWeek').className = isWeek ? "btn-action" : "btn-action btn-outline";
        document.getElementById('btnViewWeek').style.border = isWeek ? "none" : "";
        document.getElementById('nativeMonthPicker').style.display = isWeek ? 'none' : 'block';
        document.getElementById('nativeWeekPicker').style.display = isWeek ? 'block' : 'none';
        this.loadPeriodData();
    },

    changeDate: function(dir) {
        if(this.viewMode === 'week') { this.turniDate.setDate(this.turniDate.getDate() + (dir * 7)); } 
        else { this.turniDate.setMonth(this.turniDate.getMonth() + dir); }
        this.loadPeriodData();
    },

    jumpToDate: function() {
        const pickerId = this.viewMode === 'week' ? 'nativeWeekPicker' : 'nativeMonthPicker';
        const v = document.getElementById(pickerId).value;
        if(v) {
            if(this.viewMode === 'week') { this.turniDate = new Date(v); } 
            else { const [y, m] = v.split('-'); this.turniDate = new Date(y, parseInt(m)-1, 1); }
            this.loadPeriodData();
        }
    },

    evaluateDayRules: function(dateStr, dayOfWeek) {
        const orari = (this.strDataCache.settings && this.strDataCache.settings.orari) ? this.strDataCache.settings.orari : { standard: {}, range_events: [] };
        let status = { chiuso: false, spanight: false, sM: "09:00", eM: "14:00", sP: "14:00", eP: "20:00", sN: "20:00", eN: "24:00" };
        
        const stdDay = orari.standard ? orari.standard[dayOfWeek] : null;
        if(stdDay) {
            if(!stdDay.attivo) status.chiuso = true;
            status.sM = stdDay.s1 || "09:00";
            status.eM = stdDay.s2 ? stdDay.e1 : this.calcMid(stdDay.s1, stdDay.e1);
            status.sP = stdDay.s2 || this.calcMid(stdDay.s1, stdDay.e1);
            status.eP = stdDay.e2 || stdDay.e1;
        } else if (!orari.standard && orari.giorni && !orari.giorni.includes(dayOfWeek)) {
            status.chiuso = true;
        }

        if(orari.range_events && Array.isArray(orari.range_events)) {
            orari.range_events.forEach(ev => {
                if (dateStr >= ev.start && dateStr <= ev.end) {
                    if(ev.tipo === 'chiuso') { status.chiuso = true; } 
                    else if(ev.tipo === 'speciale') { status.chiuso = false; status.sM = ev.orario_start; status.eP = ev.orario_end; status.eM = this.calcMid(ev.orario_start, ev.orario_end); status.sP = status.eM; } 
                    else if(ev.tipo === 'spanight') { status.chiuso = false; status.spanight = true; status.sN = ev.orario_start; status.eN = ev.orario_end; }
                }
            });
        }
        return status;
    },

    calcMid: function(s, e) {
        let hS = parseInt((s||"09:00").split(':')[0]); let hE = parseInt((e||"20:00").split(':')[0]);
        if(isNaN(hS)) hS=9; if(isNaN(hE)) hE=20;
        return `${String(Math.floor((hS+hE)/2)).padStart(2,'0')}:00`;
    },

    loadPeriodData: async function() {
        const sid = this.currentStructId;
        this.dateKeys = [];
        
        let startD, endD;
        if(this.viewMode === 'week') {
            const dw = this.turniDate.getDay(); const diff = this.turniDate.getDate() - dw + (dw === 0 ? -6 : 1);
            startD = new Date(this.turniDate); startD.setDate(diff);
            endD = new Date(startD); endD.setDate(startD.getDate() + 6);
            document.getElementById('masterDateLabel').innerText = `SETTIMANA: ${startD.toLocaleDateString('it-IT')} - ${endD.toLocaleDateString('it-IT')}`;
            document.getElementById('nativeWeekPicker').value = `${startD.getFullYear()}-${String(startD.getMonth()+1).padStart(2,'0')}-${String(startD.getDate()).padStart(2,'0')}`;
        } else {
            startD = new Date(this.turniDate.getFullYear(), this.turniDate.getMonth(), 1);
            endD = new Date(this.turniDate.getFullYear(), this.turniDate.getMonth() + 1, 0);
            document.getElementById('masterDateLabel').innerText = `MESE DI ${startD.toLocaleString('it-IT', {month:'long', year:'numeric'}).toUpperCase()}`;
            document.getElementById('nativeMonthPicker').value = `${startD.getFullYear()}-${String(startD.getMonth()+1).padStart(2,'0')}`;
        }

        for(let d = new Date(startD); d <= endD; d.setDate(d.getDate() + 1)) {
            this.dateKeys.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`);
        }

        const snap = await this.dataRef.child(`${sid}/turni`).once('value');
        const allT = snap.val() || {};
        
        this.currentData = {}; this.dailyStatus = {};

        this.dateKeys.forEach(ds => {
            this.dailyStatus[ds] = this.evaluateDayRules(ds, new Date(ds).getDay());
            this.currentData[ds] = {};
            this.users.forEach(u => {
                const tInfo = allT[ds] && allT[ds][u.nick] ? allT[ds][u.nick] : { type: 'libero', preset: '' };
                this.currentData[ds][u.nick] = { type: tInfo.type, preset: tInfo.preset, s1: tInfo.start||'', e1: tInfo.end||'', s2: tInfo.start2||'', e2: tInfo.end2||'' };
            });
        });

        this.drawLanes();
        this.drawChart3D();
    },

    saveOrganicoSettings: function() {
        this.orgSettings = { mat: parseInt(document.getElementById('minOrgMat').value)||3, pom: parseInt(document.getElementById('minOrgPom').value)||3 };
        this.dataRef.child(`${this.currentStructId}/settings/organico_minimo`).set(this.orgSettings).then(() => {
            this.showToast("Organico Salvato!");
            document.getElementById('orgModal').style.display = 'none';
            this.drawDiagnostic();
            this.drawChart3D();
        });
    },

    drawLanes: function() {
        const container = document.getElementById('lanesBody');
        const isWeek = this.viewMode === 'week';
        let html = '';

        this.users.forEach(u => {
            html += `<div class="lane-row">`;
            html += `<div class="lane-op ${u.isManager?'manager':''}">
                        <div class="lane-op-name">${u.name||u.nick}</div>
                        <div class="lane-op-role">${u.isManager?'RESPONSABILE':'COLLABORATORE'}</div>
                     </div>`;
            
            html += `<div class="lane-days-container" id="scroll_lane_${u.nick}">`;
            
            this.dateKeys.forEach(ds => {
                const rules = this.dailyStatus[ds];
                const cell = this.currentData[ds][u.nick];
                const dObj = new Date(ds);
                const isFermo = rules.chiuso || cell.type === 'fermo';

                if(isWeek) {
                    const dayName = dObj.toLocaleDateString('it-IT', {weekday:'long'}).toUpperCase();
                    if(isFermo) {
                        html += `<div class="day-card-w day-fermo">
                                    <div class="dc-header"><div class="dc-dayname">${dayName}</div><div class="dc-date">${dObj.getDate()}/${dObj.getMonth()+1}</div></div>
                                    <i class="material-icons-round" style="color:var(--red); font-size:32px; margin:auto;">block</i>
                                    <b style="color:var(--red); font-size:12px; margin:auto;">FERMO</b>
                                 </div>`;
                    } else {
                        const p = cell.preset;
                        html += `<div class="day-card-w ${cell.type==='lavoro'?'lavoro':'libero'}">
                            <div class="dc-header"><div class="dc-dayname">${dayName}</div><div class="dc-date">${dObj.getDate()}/${dObj.getMonth()+1}</div></div>
                            <button class="preset-btn ${p==='mattina'?'active mat':''}" onclick="TurniLogic.setCell('${ds}','${u.nick}','mattina')">MATTINA</button>
                            <button class="preset-btn ${p==='pomeriggio'?'active pom':''}" onclick="TurniLogic.setCell('${ds}','${u.nick}','pomeriggio')">POMERIGGIO</button>
                            <button class="preset-btn ${p==='spezzato'?'active spe':''}" onclick="TurniLogic.setCell('${ds}','${u.nick}','spezzato')">SPEZZATO</button>
                            ${rules.spanight ? `<button class="preset-btn ${p==='sera'?'active ser':''}" style="border-color:var(--t-ser); color:var(--t-ser);" onclick="TurniLogic.setCell('${ds}','${u.nick}','sera')">SERA</button>` : ''}
                            <button class="preset-btn ${p==='libero'?'active rip':''}" onclick="TurniLogic.setCell('${ds}','${u.nick}','libero')">RIPOSO</button>
                            
                            ${cell.type === 'lavoro' ? `
                            <div class="time-row"><input type="time" id="c_s1_${ds}_${u.nick}" value="${cell.s1}" oninput="TurniLogic.flagEdit()"><input type="time" id="c_e1_${ds}_${u.nick}" value="${cell.e1}" oninput="TurniLogic.flagEdit()"></div>
                            ${cell.s2 || p==='spezzato' ? `<div class="time-row"><input type="time" id="c_s2_${ds}_${u.nick}" value="${cell.s2}" oninput="TurniLogic.flagEdit()"><input type="time" id="c_e2_${ds}_${u.nick}" value="${cell.e2}" oninput="TurniLogic.flagEdit()"></div>`:''}
                            ` : ''}
                        </div>`;
                    }
                } else {
                    const dNameShort = dObj.toLocaleDateString('it-IT', {weekday:'short'}).charAt(0).toUpperCase();
                    if(isFermo) {
                        html += `<div class="day-card-m day-fermo"><div class="dm-day">${dNameShort}</div><div class="dm-num">${dObj.getDate()}</div><div class="m-badge b-fer">F</div></div>`;
                    } else {
                        let bClass = 'b-rip'; let label = 'R';
                        if(cell.type === 'lavoro') {
                            if(cell.preset === 'mattina') { bClass='b-mat'; label='M'; }
                            else if(cell.preset === 'pomeriggio') { bClass='b-pom'; label='P'; }
                            else if(cell.preset === 'spezzato') { bClass='b-spe'; label='S'; }
                            else if(cell.preset === 'sera') { bClass='b-ser'; label='N'; }
                        }
                        html += `<div class="day-card-m" onclick="TurniLogic.openQuickShift('${ds}','${u.nick}')"><div class="dm-day">${dNameShort}</div><div class="dm-num">${dObj.getDate()}</div><div class="m-badge ${bClass}">${label}</div></div>`;
                    }
                }
            });
            html += `</div></div>`;
        });

        container.innerHTML = html;
        this.drawDiagnostic();
        this.syncScrolls();
    },

    syncScrolls: function() {
        const lanes = document.querySelectorAll('.lane-days-container');
        const diag = document.getElementById('laneDiagnosticArea');
        lanes.forEach(l => {
            l.addEventListener('scroll', (e) => {
                if(diag) diag.scrollLeft = e.target.scrollLeft;
                lanes.forEach(otherL => { if(otherL !== e.target) otherL.scrollLeft = e.target.scrollLeft; });
            });
        });
    },

    setCell: function(ds, nick, presetKey) {
        const rules = this.dailyStatus[ds];
        if(rules.chiuso) return; 
        
        const cell = this.currentData[ds][nick];
        cell.type = presetKey === 'libero' ? 'libero' : 'lavoro';
        cell.preset = presetKey;
        
        if(presetKey === 'mattina') { cell.s1 = rules.sM; cell.e1 = rules.eM; cell.s2=''; cell.e2=''; }
        else if(presetKey === 'pomeriggio') { cell.s1 = rules.sP; cell.e1 = rules.eP; cell.s2=''; cell.e2=''; }
        else if(presetKey === 'sera') { cell.s1 = rules.sN; cell.e1 = rules.eN; cell.s2=''; cell.e2=''; }
        else if(presetKey === 'spezzato') { cell.s1 = rules.sM; cell.e1 = rules.eM; cell.s2 = rules.sP; cell.e2 = rules.eP; }
        else if(presetKey === 'libero') { cell.s1=''; cell.e1=''; cell.s2=''; cell.e2=''; }
        
        this.drawLanes();
        this.drawChart3D();
    },

    openQuickShift: function(ds, nick) {
        const rules = this.dailyStatus[ds];
        if(rules.chiuso) return;
        document.getElementById('qs_date').value = ds; document.getElementById('qs_user').value = nick;
        document.getElementById('qs_btn_sera').style.display = rules.spanight ? 'block' : 'none';
        document.getElementById('quickShiftModal').style.display = 'flex';
    },
    applyQuickShift: function(preset) {
        document.getElementById('quickShiftModal').style.display = 'none';
        this.setCell(document.getElementById('qs_date').value, document.getElementById('qs_user').value, preset);
    },

    // FILTRO DI PULIZIA ANTI-UNDEFINED
    flagEdit: function() {
        this.users.forEach(u => {
            this.dateKeys.forEach(ds => {
                if(!this.dailyStatus[ds].chiuso && this.currentData[ds][u.nick].type === 'lavoro' && this.viewMode === 'week') {
                    const s1 = document.getElementById(`c_s1_${ds}_${u.nick}`); this.currentData[ds][u.nick].s1 = s1 ? (s1.value || '') : '';
                    const e1 = document.getElementById(`c_e1_${ds}_${u.nick}`); this.currentData[ds][u.nick].e1 = e1 ? (e1.value || '') : '';
                    const s2 = document.getElementById(`c_s2_${ds}_${u.nick}`); this.currentData[ds][u.nick].s2 = s2 ? (s2.value || '') : '';
                    const e2 = document.getElementById(`c_e2_${ds}_${u.nick}`); this.currentData[ds][u.nick].e2 = e2 ? (e2.value || '') : '';
                }
            });
        });
    },

    drawDiagnostic: function() {
        const area = document.getElementById('laneDiagnosticArea');
        if(!area) return;
        const isWeek = this.viewMode === 'week';
        let html = '';

        this.dateKeys.forEach(ds => {
            const rules = this.dailyStatus[ds];
            if(rules.chiuso) {
                html += `<div class="diag-box ${isWeek?'diag-box-w':'diag-box-m'}"><div class="diag-status" style="background:transparent;"></div></div>`;
                return;
            }
            let cM = 0; let cP = 0;
            this.users.forEach(u => { const p = this.currentData[ds][u.nick].preset; if(p==='mattina'||p==='spezzato') cM++; if(p==='pomeriggio'||p==='spezzato') cP++; });
            
            const isErr = cM < this.orgSettings.mat || cP < this.orgSettings.pom;
            html += `<div class="diag-box ${isWeek?'diag-box-w':'diag-box-m'}"><div class="diag-status ${isErr?'diag-err':'diag-ok'}" title="Mat:${cM} Pom:${cP}">${isErr ? '⚠ SOTTO ORG.' : '✓ OK'}</div></div>`;
        });
        area.innerHTML = html;
    },

    drawChart3D: function() {
        const area = document.getElementById('chart3DArea'); 
        if(!area) return; area.innerHTML = "";
        
        let limitCabine = (this.strDataCache.license && this.strDataCache.license.max_cabine) ? parseInt(this.strDataCache.license.max_cabine) : 5;
        const ceilingHeight = limitCabine * 20; 
        area.innerHTML += `<div class="glass-ceiling" style="bottom:${ceilingHeight + 10}px;"><span>Limite Cabine (${limitCabine})</span></div>`;

        this.dateKeys.forEach(ds => {
            const rules = this.dailyStatus[ds];
            const dObj = new Date(ds);
            let html = `<div class="bar-group">`;
            
            if(rules.chiuso) {
                html += `<div class="bar-tile-fermo" title="STRUTTURA CHIUSA"></div><span class="bar-label" style="color:var(--red);">FERMO</span>`;
            } else {
                let activeCount = 0;
                this.users.forEach(u => { if(this.currentData[ds][u.nick].type === 'lavoro') activeCount++; });
                const isUnderStaffed = activeCount < Math.max(this.orgSettings.mat, this.orgSettings.pom);
                let h = activeCount * 20; if(h === 0) h = 5;
                
                html += `<div class="bar-value">${activeCount}</div>`;
                html += `<div class="bar-3d ${isUnderStaffed?'warning':'ok'}" style="height:${h}px;" title="Operatori: ${activeCount}"></div>`;
                html += `<span class="bar-label">${dObj.getDate()}/${dObj.getMonth()+1}</span>`;
            }
            html += `</div>`;
            area.innerHTML += html;
        });
    },

    // --- SALVATAGGIO MANUALE INFALLIBILE ---
    saveAllTurni: function() {
        if(this.viewMode === 'week') this.flagEdit(); 
        
        const sid = this.currentStructId;
        let promises = [];
        
        this.dateKeys.forEach(ds => {
            const rules = this.dailyStatus[ds];
            this.users.forEach(u => {
                const cell = this.currentData[ds][u.nick];
                const ref = this.dataRef.child(`${sid}/turni/${ds}/${u.nick}`);
                
                if(rules.chiuso || cell.type === 'fermo') {
                    promises.push(ref.set({ type: 'fermo' }));
                } else if(cell.type === 'libero') {
                    promises.push(ref.remove());
                } else {
                    // FILTRO DI SICUREZZA ASSOLUTO (Niente 'undefined' inviati a Firebase)
                    promises.push(ref.set({ 
                        type: 'lavoro', 
                        preset: cell.preset || 'personalizzato', 
                        start: cell.s1 || '', 
                        end: cell.e1 || '', 
                        start2: cell.s2 || '', 
                        end2: cell.e2 || '' 
                    }));
                }
            });
        });
        
        Promise.all(promises).then(() => {
            this.showToast("Planning Salvato con Successo!");
        }).catch(err => { 
            console.error(err); 
            alert("Errore nel salvataggio. Riprovare."); 
        });
    },

    exportPDF: function() {
        const structName = this.strDataCache.name || "Struttura";
        const isWeek = this.viewMode === 'week';
        const docTitle = isWeek ? `Planning Settimanale - ${structName}` : `Foglio Presenze Mensile - ${structName}`;
        const periodStr = document.getElementById('masterDateLabel').innerText;

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF('landscape');
        
        doc.setFontSize(16); doc.text(docTitle, 14, 15);
        doc.setFontSize(10); doc.setTextColor(100); doc.text(periodStr, 14, 22);

        const head = ['Operatore']; const body = []; 
        this.dateKeys.forEach(ds => head.push(new Date(ds).toLocaleDateString('it-IT', {weekday:'short', day:'2-digit'}).toUpperCase()));

        this.users.forEach(u => {
            const row = [u.name || u.nick];
            this.dateKeys.forEach(ds => {
                const rules = this.dailyStatus[ds];
                const cell = this.currentData[ds][u.nick];
                if(rules.chiuso || cell.type === 'fermo') { row.push(isWeek ? "FERMO" : "F"); } 
                else if(cell.type === 'lavoro') {
                    if(isWeek) row.push(`${cell.s1}-${cell.e1} ${cell.s2 ? '\\n'+cell.s2+'-'+cell.e2 : ''}`);
                    else row.push((cell.preset || '').charAt(0).toUpperCase()); 
                } else { row.push(isWeek ? "RIPOSO" : "R"); }
            });
            body.push(row);
        });

        doc.autoTable({ startY: 30, head: [head], body: body, theme: 'grid', styles: { fontSize: isWeek ? 8 : 7, cellPadding: 2, halign: 'center', valign: 'middle' }, headStyles: { fillColor: [168, 85, 247], halign: 'center' } });
        doc.save(`Planning_${structName}_${Date.now()}.pdf`);
    }
};

document.addEventListener("DOMContentLoaded", () => TurniLogic.init());