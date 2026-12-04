# Verificación de identidad por Soporte

1. Entra en **Verifica tu identidad**, acepta la autorización y pulsa **Solicitar verificación**.
2. Elige tu documento. Captura o sube el frente y el reverso cuando corresponda. Toma tu selfie con la cámara. Revisa las fotos antes de enviarlas.
3. Un moderador o administrador abre **Soporte → Verificaciones** y revisa las tres fotos (dos para pasaporte). Comprueba la identidad, la vigencia del documento y la mayoría de edad antes de decidir.
4. Registra la aprobación o el rechazo y el motivo. La persona puede usar **Consultar mi verificación** para ver su estado.

Las fotos se guardan en MongoDB temporalmente. El acceso requiere una cuenta de Soporte y autorización vigente. Se eliminan al resolver o revocar la solicitud. El acceso caduca a los siete días y el índice TTL elimina las solicitudes pendientes vencidas. El historial de decisiones conserva el resultado, la fecha, el moderador y el motivo.

MongoDB Atlas o un replica set local permiten actualizar la cuenta y su solicitud en la misma transacción.
