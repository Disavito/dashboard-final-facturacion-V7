import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Loader2, Send, Search, RotateCcw, Info } from 'lucide-react';
import { NotaCreditoFormValues, NotaCreditoFormSchema, DocumentoAfectado, NotaCreditoPayload, DetallePayloadSchema } from '@/lib/types/invoicing';
import { fetchDocumentoAfectado, issueNotaCredito } from '@/lib/api/invoicingApi';
import { useToast } from '@/components/ui/use-toast';
import { 
  DEFAULT_SERIE_NOTA_CREDITO_BOLETA,
  DEFAULT_SERIE_NOTA_CREDITO_FACTURA,
  CREDIT_NOTE_REASONS,
  DEFAULT_MONEDA,
  COMPANY_ID,
  BRANCH_ID,
} from '@/lib/constants';
import { useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';

const getTodayDate = () => new Date().toISOString().split('T')[0];

const defaultValues: NotaCreditoFormValues = {
  documento_afectado_tipo: 'boleta',
  documento_afectado_serie: '',
  documento_afectado_numero: '',
  motivo_codigo: '',
  motivo_descripcion: '',
  serie: DEFAULT_SERIE_NOTA_CREDITO_BOLETA,
  fecha_emision: getTodayDate(),
  moneda: DEFAULT_MONEDA,
  client: {
    tipo_documento: '',
    numero_documento: '',
    razon_social: '',
  },
  detalles: [],
};

const transformDataToPayload = (data: NotaCreditoFormValues, originalDocument: DocumentoAfectado): NotaCreditoPayload => {
    const isAnulacion = ['01', '02', '06'].includes(data.motivo_codigo);
    
    let payloadDetalles: z.infer<typeof DetallePayloadSchema>[] = [];

    if (isAnulacion && data.detalles.length > 0) {
        const totalConIgv = originalDocument.mto_imp_venta;
        const igvPercentage = data.detalles[0].porcentaje_igv;
        const valorUnitarioSinIgv = totalConIgv / (1 + (igvPercentage / 100));

        payloadDetalles.push({
            codigo: 'ANULACION',
            descripcion: data.motivo_descripcion,
            unidad: 'NIU',
            cantidad: 1,
            mto_valor_unitario: parseFloat(valorUnitarioSinIgv.toFixed(2)),
            porcentaje_igv: igvPercentage,
            tip_afe_igv: data.detalles[0].tip_afe_igv,
        });
    } else {
        // Para otros casos, la API espera los items originales que se están corrigiendo/devolviendo.
        // El valor unitario en el payload debe ser SIN IGV.
        payloadDetalles = data.detalles.map(d => ({
            ...d,
            mto_valor_unitario: parseFloat((d.mto_valor_unitario / (1 + d.porcentaje_igv / 100)).toFixed(2)),
        }));
    }

    const payload: NotaCreditoPayload = {
        company_id: COMPANY_ID,
        branch_id: BRANCH_ID,
        serie: data.serie,
        fecha_emision: data.fecha_emision,
        moneda: data.moneda,
        tipo_doc_afectado: data.documento_afectado_tipo === 'boleta' ? '03' : '01',
        num_doc_afectado: `${data.documento_afectado_serie}-${data.documento_afectado_numero}`,
        cod_motivo: data.motivo_codigo,
        des_motivo: data.motivo_descripcion,
        client: {
            ...data.client,
            nombre_comercial: data.client.nombre_comercial || undefined,
            direccion: data.client.direccion || undefined,
            ubigeo: data.client.ubigeo || undefined,
            distrito: data.client.distrito || undefined,
            provincia: data.client.provincia || undefined,
            departamento: data.client.departamento || undefined,
            telefono: data.client.telefono || undefined,
            email: data.client.email || undefined,
        },
        detalles: payloadDetalles,
    };
    return payload;
};


const NotaCreditoForm = () => {
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [documentoEncontrado, setDocumentoEncontrado] = useState<DocumentoAfectado | null>(null);

  const form = useForm<NotaCreditoFormValues>({
    resolver: zodResolver(NotaCreditoFormSchema),
    defaultValues,
    mode: 'onChange',
  });

  const { fields, replace } = useFieldArray({
    control: form.control,
    name: 'detalles',
  });

  const handleDocumentSearch = async () => {
    const { documento_afectado_tipo, documento_afectado_serie, documento_afectado_numero } = form.getValues();
    if (!documento_afectado_serie || !documento_afectado_numero) {
      toast({ title: "Datos incompletos", description: "Por favor, ingrese la serie y el número del documento.", variant: "warning" });
      return;
    }

    setIsSearching(true);
    setDocumentoEncontrado(null);
    form.reset({ ...defaultValues, documento_afectado_tipo, documento_afectado_serie, documento_afectado_numero });

    try {
      const result = await fetchDocumentoAfectado(documento_afectado_tipo, documento_afectado_serie, documento_afectado_numero);
      if (result) {
        setDocumentoEncontrado(result);
        form.setValue('client', result.client);
        form.setValue('moneda', result.moneda);
        replace(result.detalles); // Rellena los detalles del formulario
        toast({ title: "Documento Encontrado", description: `Se cargaron los datos del comprobante.`, variant: "success" });
      } else {
        toast({ title: "No Encontrado", description: "No se encontró ningún documento con la serie y número especificados.", variant: "destructive" });
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Error desconocido.";
      toast({ title: "Error de Búsqueda", description: errorMessage, variant: "destructive" });
    } finally {
      setIsSearching(false);
    }
  };
  
  const handleReset = () => {
    form.reset(defaultValues);
    setDocumentoEncontrado(null);
    setIsSubmitting(false);
  };

  const onSubmit = async (data: NotaCreditoFormValues) => {
    if (!documentoEncontrado) {
        toast({ title: "Error", description: "No hay un documento original cargado.", variant: "destructive" });
        return;
    }
    setIsSubmitting(true);
    try {
        const payload = transformDataToPayload(data, documentoEncontrado);
        console.log("Payload para la API:", JSON.stringify(payload, null, 2));
        
        const response = await issueNotaCredito(payload);

        if (response.success) {
            toast({
                title: "Nota de Crédito Emitida",
                description: `El documento ${response.data.numero_completo} ha sido generado con éxito.`,
                variant: "success",
            });
            handleReset();
        } else {
            toast({
                title: "Error al Emitir",
                description: response.message || "Ocurrió un error desconocido.",
                variant: "destructive",
            });
        }
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Error de Conexión con la API.";
        toast({
            title: "Error de Emisión",
            description: errorMessage,
            variant: "destructive",
        });
    } finally {
        setIsSubmitting(false);
    }
  };

  const selectedReasonCode = form.watch('motivo_codigo');
  const isAnulacion = ['01', '02', '06'].includes(selectedReasonCode);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">
        
        {/* SECCIÓN 1: BÚSQUEDA DEL DOCUMENTO A MODIFICAR */}
        <Card className="bg-surface border-primary/30 shadow-xl">
          <CardHeader>
            <CardTitle className="text-xl text-primary">1. Comprobante de Venta a Modificar</CardTitle>
            <CardDescription>Ingrese los datos del documento original para cargar su información.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-6 items-end">
            <FormField
              control={form.control}
              name="documento_afectado_tipo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Tipo</FormLabel>
                  <Select onValueChange={(value) => {
                      field.onChange(value);
                      const newSerie = value === 'boleta' ? DEFAULT_SERIE_NOTA_CREDITO_BOLETA : DEFAULT_SERIE_NOTA_CREDITO_FACTURA;
                      form.setValue('serie', newSerie);
                  }} defaultValue={field.value}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Seleccione tipo" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="boleta">Boleta de Venta</SelectItem>
                      <SelectItem value="factura">Factura</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="documento_afectado_serie"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Serie</FormLabel>
                  <FormControl><Input placeholder="B001" {...field} /></FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="documento_afectado_numero"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Número</FormLabel>
                  <FormControl><Input placeholder="12345" {...field} /></FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="button" onClick={handleDocumentSearch} disabled={isSearching} className="w-full">
              {isSearching ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Search className="h-4 w-4 mr-2" />}
              Buscar Documento
            </Button>
          </CardContent>
        </Card>

        {documentoEncontrado && (
          <>
            {/* SECCIÓN 2: MOTIVO DE LA NOTA DE CRÉDITO */}
            <Card className="bg-surface border-accent/30 shadow-xl">
              <CardHeader>
                <CardTitle className="text-xl text-accent">2. Motivo de la Emisión</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <FormField
                  control={form.control}
                  name="motivo_codigo"
                  render={({ field }) => (
                    <FormItem className="md:col-span-1">
                      <FormLabel>Motivo SUNAT</FormLabel>
                      <Select onValueChange={(value) => {
                          field.onChange(value);
                          const reasonName = CREDIT_NOTE_REASONS.find(r => r.code === value)?.name;
                          form.setValue('motivo_descripcion', reasonName || '');
                      }} defaultValue={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Seleccione un motivo" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {CREDIT_NOTE_REASONS.map(reason => (
                            <SelectItem key={reason.code} value={reason.code}>{reason.code} - {reason.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="motivo_descripcion"
                  render={({ field }) => (
                    <FormItem className="md:col-span-2">
                      <FormLabel>Descripción del Motivo</FormLabel>
                      <FormControl><Input placeholder="Detalle del motivo" {...field} /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </CardContent>
            </Card>

            {/* SECCIÓN 3: DETALLES Y TOTALES */}
            <Card className="bg-surface border-secondary/30 shadow-xl">
              <CardHeader>
                <CardTitle className="text-xl text-secondary">3. Detalles del Comprobante Original</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {isAnulacion && (
                  <Alert variant="default" className="bg-primary/10 border-primary/30 text-primary">
                    <Info className="h-4 w-4 !text-primary" />
                    <AlertTitle>Modo Anulación</AlertTitle>
                    <AlertDescription>
                      Para motivos de anulación, todos los items del documento original se incluirán como un único monto total en la nota de crédito.
                    </AlertDescription>
                  </Alert>
                )}
                {fields.map((item) => (
                  <div key={item.id} className="p-4 border border-border rounded-lg bg-card/50 space-y-2">
                    <p className="font-semibold">{item.descripcion}</p>
                    <div className="flex justify-between text-sm text-textSecondary">
                      <span>Cantidad: {item.cantidad}</span>
                      <span>P. Unitario (con IGV): S/ {Number(item.mto_valor_unitario).toFixed(2)}</span>
                      <span>Subtotal: S/ {(Number(item.cantidad) * Number(item.mto_valor_unitario)).toFixed(2)}</span>
                    </div>
                  </div>
                ))}
                <div className="text-right font-bold text-xl mt-4">
                  Total a Anular/Corregir: S/ {documentoEncontrado.mto_imp_venta.toFixed(2)}
                </div>
              </CardContent>
            </Card>

            <div className="flex flex-col md:flex-row gap-4">
              <Button 
                type="submit" 
                className="w-full py-6 text-lg font-semibold"
                disabled={isSubmitting || !form.formState.isValid}
              >
                {isSubmitting ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Send className="mr-2 h-5 w-5" />}
                Emitir Nota de Crédito
              </Button>
              <Button 
                type="button" 
                variant="outline"
                onClick={handleReset}
                className="w-full py-6 text-lg font-semibold"
              >
                <RotateCcw className="mr-2 h-5 w-5" />
                Cancelar / Nueva Búsqueda
              </Button>
            </div>
          </>
        )}
      </form>
    </Form>
  );
};

export default NotaCreditoForm;
