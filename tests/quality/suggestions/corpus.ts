/**
 * Escritos inventados para medir las sugerencias «?» (ADR-274). El dataset de
 * referencia es demasiado fácil: con NER encendido no produce ninguna.
 *
 * Cada dato va marcado en el texto: `[[P:Ana Gómez]]`. Lo que no está marcado
 * no es un dato, y una detección ahí es ruido. P = persona, O = organización,
 * A = domicilio, N = documento, U = CUIT/CUIL, T = teléfono, F = fecha,
 * M = matrícula, E = email, L = patente.
 *
 * Una ciudad suelta y un organismo público no se marcan: por decisión del
 * mantenedor son ruido (`Propuestas_Conversor_Y_Deteccion_2026-12-23.md` §8).
 *
 * Los `reserved` no se miran para ajustar reglas: son la evaluación final.
 */
export interface CorpusDocument {
  readonly id: string;
  readonly reserved: boolean;
  /** Una entrada por página; un renglón por línea. */
  readonly pages: ReadonlyArray<string>;
}

export const CORPUS: ReadonlyArray<CorpusDocument> = [
  {
    id: "demanda",
    reserved: false,
    pages: [
      `PROMUEVE DEMANDA POR DAÑOS Y PERJUICIOS
Señor Juez:
[[P:MARIELA SUAREZ]], DNI [[N:28.114.903]], con domicilio real en calle
[[A:Belgrano 1234]], piso 3, de la ciudad de Rosario, con el patrocinio
letrado del Dr. [[P:Tomás Echegoyen]], [[M:T° 45 F° 123]], a V.S. digo:
I. OBJETO
Que vengo a promover demanda contra [[P:Ricardo Paz]] y contra
[[O:Transportes del Litoral S.R.L.]], CUIT [[U:30-71234567-1]], por la suma
de $ 12.345.678,50 con más sus intereses y costas.
II. HECHOS
El día [[F:05/03/2021]], en la esquina de Santa Fe y Corrientes, el
demandado [[P:Paz]] conducía el vehículo dominio [[L:AB123CD]] cuando
embistió a la actora. La Municipalidad de Rosario labró el acta.
Intervino la Comisaría 2da. y el Hospital Provincial del Centenario.`,
      `III. DERECHO
Fundo el derecho en el art. 1757 del Código Civil y Comercial, en la
LEY 24.449 y en la jurisprudencia de la Cámara de Apelaciones.
IV. PRUEBA
Testimonial: [[P:Gómez Laura]], [[P:Oscar Ferreyra]] y [[P:Nélida Quiroga]].
Pericial: se designe perito mecánico al Ing. [[P:Bermúdez]].
Informativa: se libre oficio al Registro de la Propiedad Automotor.
V. PETITORIO
Por lo expuesto solicito se haga lugar a la demanda.
Proveer de conformidad, SERÁ JUSTICIA.
[[P:Suarez]] firma en prueba de conformidad.
Dr. [[P:Tomás Echegoyen]]
ABOGADO`,
    ],
  },
  {
    id: "sentencia",
    reserved: false,
    pages: [
      `PODER JUDICIAL DE LA NACIÓN
JUZGADO NACIONAL EN LO CIVIL N° 58
Buenos Aires, [[F:12 de marzo de 2020]].
AUTOS Y VISTOS:
Los presentes caratulados "[[P:FERNÁNDEZ, OLGA BEATRIZ]] C/ [[P:MOLINA, HUGO]]
S/ DIVORCIO", que tramitan ante la Secretaría Única.
Y CONSIDERANDO:
Que la señora [[P:Olga Beatriz Fernández]] solicita la disolución del vínculo.
Que corrido el traslado, [[P:Molina]] guardó silencio.
Que el Ministerio Público Fiscal dictaminó a fs. 45.
Que el Banco de la Nación Argentina informó la cuenta de [[P:Fernández]].
Por ello, RESUELVO:
Decretar el divorcio de [[P:Hugo Molina]] y [[P:Olga Beatriz Fernández]].
Regístrese, notifíquese y oportunamente ARCHÍVESE.
[[P:Marta Iriarte]]
JUEZA`,
    ],
  },
  {
    id: "contrato",
    reserved: false,
    pages: [
      `CONTRATO DE LOCACIÓN
Entre el Sr. [[P:Ernesto Villalba]], en adelante EL LOCADOR, y la firma
[[O:Panificadora Don Tito S.A.]], en adelante LA LOCATARIA, representada por
su presidente [[P:Villalba Norma]], se conviene lo siguiente:
PRIMERA: El locador cede el inmueble de [[A:San Martín 455]], Córdoba.
SEGUNDA: El precio mensual es de $ 450.000 pagaderos del 1 al 10.
TERCERA: Las partes se someten a los Tribunales Ordinarios de Córdoba.
CUARTA: La Locataria contratará un seguro en La Segunda.
QUINTA: [[O:Panificadora Don Tito]] no podrá ceder el contrato.
Teléfono de contacto: [[T:(0351) 422-7788]]. Correo: [[E:administracion@example.com]]
En prueba de conformidad se firman dos ejemplares.
Firma: ______________   Aclaración: [[P:Ernesto Villalba]]
Firma: ______________   Aclaración: [[P:Norma Villalba]]`,
    ],
  },
  {
    id: "acta",
    reserved: false,
    pages: [
      `ACTA DE AUDIENCIA
En la ciudad de La Plata, a los [[F:14 días del mes de julio de 2022]],
comparecen ante el Ministerio de Trabajo de la Provincia:
Por la parte actora: [[P:Ledesma, Juan Cruz]], D.N.I. [[N:31.555.210]]
Por la demandada: [[P:Ana Clara Bustos]], Mat. [[M:12345]]
Por el sindicato: [[P:Raúl Ordóñez]], Secretario General de la UOM.
Abierto el acto, el Sr. [[P:Ledesma]] ratifica el reclamo iniciado contra
[[O:Metalúrgica Quilmes]] por diferencias salariales.
La Dra. [[P:Bustos]] solicita un cuarto intermedio.
El funcionario actuante fija nueva audiencia para el [[F:28 de julio de 2022]].
Leída que fue, firman los comparecientes. CONSTE.
[[P:LEDESMA]]          [[P:BUSTOS]]          [[P:ORDÓÑEZ]]
Dirección General de Relaciones Laborales`,
    ],
  },
  {
    id: "pericia",
    reserved: false,
    pages: [
      `INFORME PERICIAL MÉDICO
Paciente: [[P:Quiroga Elsa]]   Edad: 54 años
Domicilio: [[A:Av. Mitre 2210]], Avellaneda
Obra Social: OSDE   Historia Clínica N° 88123
ANTECEDENTES
La paciente refiere traumatismo de hombro derecho en accidente laboral
ocurrido en la planta de [[O:Textil Barracas]] mientras cumplía tareas.
Fue asistida en el Hospital Fiorito y derivada al Sanatorio Itoiz.
EXAMEN FÍSICO
Limitación funcional del hombro derecho. Signo de Neer positivo.
Maniobra de Jobe positiva. Resto sin particularidades.
CONCLUSIÓN
La Sra. [[P:Quiroga]] presenta una incapacidad parcial y permanente del 12%.
Baremo utilizado: Altube Rinaldi. Es cuanto debo informar.
Dr. [[P:Emilio Sandoval]]
Médico Legista. M.P. [[M:44.871]]`,
      `ANEXO I. ESTUDIOS COMPLEMENTARIOS
Resonancia Magnética: ruptura parcial del tendón supraespinoso.
Radiografía de Tórax: sin alteraciones pleuropulmonares.
Electromiograma: dentro de parámetros normales.
ANEXO II. BIBLIOGRAFÍA
Tratado de Medicina Legal. Editorial Médica Panamericana, Madrid.
Tabla de Balthazard. Decreto 659/96.
[[P:Sandoval]] suscribe el presente.`,
    ],
  },
  {
    id: "denuncia",
    reserved: false,
    pages: [
      `POLICÍA DE LA PROVINCIA DE BUENOS AIRES
COMISARÍA TERCERA DE LANÚS
En Lanús, a los 3 días de enero, siendo las 14:30 horas, se presenta
quien acredita ser [[P:Débora Nahir Coria]], argentina, de 29 años,
domiciliada en [[A:Pasaje Los Andes 88]], y DENUNCIA:
Que su vecino [[P:Gastón Leiva]], alias "Tucu", la amenazó.
Que [[P:Leiva]] trabaja en [[O:Frigorífico El Trébol]].
Que fueron testigos [[P:Mirta]] y su hijo [[P:Brian Coria]].
Que el hecho ocurrió frente a la Escuela Nº 14 de Villa Diamante.
Se da intervención a la Unidad Funcional de Instrucción Nº 5.
Ayudante de Guardia: Oficial Subinspector [[P:Cabral]].
Se hace saber lo normado por el Art. 245 del Código Penal.`,
    ],
  },
  {
    id: "recibo",
    reserved: false,
    pages: [
      `RECIBO DE HABERES
Empleador: [[O:Distribuidora Pampeana S.A.S.]]   CUIT [[U:30-70998877-4]]
Apellido y Nombre          Legajo     Categoría
[[P:Barrios Celia Inés]]          00451      Administrativa B
[[P:Toledo Ramón]]              00452      Chofer de Primera
[[P:Zárate Lucio]]              00453      Ayudante
Convenio Colectivo de Trabajo 130/75. Empleados de Comercio.
Sueldo Básico            $ 812.345,00
Antigüedad               $  81.234,50
Jubilación               $  98.296,00
Ley 19.032               $  26.808,00
Obra Social OSECAC       $  26.808,00
Lugar y fecha de pago: Santa Rosa, La Pampa
Recibí conforme. Firma del Empleado`,
    ],
  },
  {
    id: "carta",
    reserved: false,
    pages: [
      `CARTA DOCUMENTO
REMITENTE: [[P:PATRICIA LORENA AGUIRRE]]
[[A:Rivadavia 7801]] 4° B, CABA
DESTINATARIO: [[O:Constructora Austral]]
[[A:Lavalle 1290]], CABA
Intimo plazo 48 horas aclare situación laboral ante negativa de tareas
notificada por su encargado, señor [[P:Nieto]], el [[F:11/08/2023]], bajo
apercibimiento de considerarme despedida por su exclusiva culpa.
Art. 245 LCT. Ley 25.323. Hago reserva de iniciar acciones ante el SECLO.
QUEDA UD. DEBIDAMENTE NOTIFICADO.
[[P:AGUIRRE PATRICIA]]
DNI [[N:27 333 981]]`,
    ],
  },
  {
    id: "resolucion",
    reserved: true,
    pages: [
      `GOBIERNO DE LA PROVINCIA DE MENDOZA
DIRECCIÓN GENERAL DE ESCUELAS
RESOLUCIÓN N° 1182
VISTO el Expediente iniciado por la docente [[P:Graciela Moyano]]; y
CONSIDERANDO:
Que la Junta Calificadora de Méritos se expidió favorablemente.
Que obra informe de la Asesoría Letrada suscripto por [[P:Funes, Diego]].
Que la Escuela Normal Superior cuenta con el cargo vacante.
EL DIRECTOR GENERAL DE ESCUELAS RESUELVE:
Artículo 1°: Désignese a [[P:Moyano Graciela]], CUIL [[U:27-22456789-3]].
Artículo 2°: Comuníquese a la Delegación Regional Sur, San Rafael.
Artículo 3°: Publíquese en el Boletín Oficial y archívese.
Lic. [[P:Abel Peralta]]
DIRECTOR GENERAL`,
    ],
  },
  {
    id: "testamento",
    reserved: true,
    pages: [
      `ESCRITURA NÚMERO DOSCIENTOS DOCE
En la ciudad de Salta, Capital de la Provincia del mismo nombre, ante mí,
[[P:Irma Collado]], Escribana Titular del Registro Notarial N° 77, comparece
[[P:Don Anselmo Robles]], viudo de [[P:Teresa Luna]], con domicilio en
[[A:calle Balcarce 960]], y dice:
Que instituye herederos a sus hijos [[P:Robles Mauricio]] y [[P:Inés Robles]].
Que lega a la [[O:Fundación Manos Abiertas]] el inmueble de Cafayate.
Que designa albacea al Dr. [[P:Saravia]].
Que revoca todo testamento anterior.
Leo al compareciente, quien firma por ante mí. DOY FE.
[[P:ROBLES]]
Colegio de Escribanos de Salta`,
      `CONCUERDA con su escritura matriz que pasó ante mí al folio 344.
Para [[P:Mauricio Robles]] expido esta Primera Copia en dos fojas.
Salta, fecha de su otorgamiento.
[[P:Collado]], Escribana.`,
    ],
  },
  {
    id: "alimentos",
    reserved: true,
    pages: [
      `INCIDENTE DE AUMENTO DE CUOTA ALIMENTARIA
Tribunal Colegiado de Familia N° 3 de Santa Fe
Santa Fe, 9 de octubre.
Proveyendo el escrito cargo N° 5521 de la Dra. [[P:Lucrecia Vera]]:
Por presentada, domiciliada y en el carácter invocado.
Cítese al Sr. [[P:Damián Escobar]] a la audiencia del día 21 a las 9 hs.
Líbrese oficio a la empleadora [[O:Lácteos Cuenca Verde]] para que retenga
el 30% de los haberes de [[P:Escobar]] y lo deposite en el Nuevo Banco.
Dése intervención a la Defensoría General y al Equipo Interdisciplinario.
Notifiquen: [[P:Acosta]] y/o [[P:Ruiz Díaz]].
Fdo.: [[P:CARRANZA, SILVIA]] - Jueza de Trámite.`,
    ],
  },
  {
    id: "historia",
    reserved: true,
    pages: [
      `EPICRISIS
Apellido y Nombre: [[P:Maidana, Rosa Elena]]
Ingreso: Unidad de Terapia Intensiva. Hospital Italiano.
Médico tratante: Dra. [[P:Verónica Pizarro]]
Diagnóstico: Neumonía Aguda de la Comunidad.
Evolución: favorable con Ampicilina Sulbactam. Kinesiología respiratoria.
Interconsulta con Neumonología (Dr. [[P:Britos]]).
Test de Glasgow 15/15. Escala de Braden sin riesgo.
Se conversa con familiares, su hija [[P:Yamila]] queda como responsable.
Egreso a domicilio, [[A:Las Heras 340]], Morón. Control en 7 días.
[[P:Pizarro Verónica]]
Clínica Médica`,
    ],
  },
];
