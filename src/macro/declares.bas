Declare Function dcCreatePoint App (ByVal x As Double, ByVal y  As Double) As Boolean
Declare Function dcCreateLine App (ByVal xa As Double, ByVal ya  As Double, ByVal xb  As Double, ByVal yb  As Double) As Boolean
Declare Function dcCreateSpline App (ByRef pt() As Double, ByVal n As Long, ByVal b As Boolean) As Boolean
Declare Function dcCreateCircle App (ByVal x As Double, ByVal y  As Double, ByVal r As Double) As Boolean
Declare Function dcCreateCircleEx App (ByVal a As Double, ByVal b As Double, ByVal c As Double, ByVal d As Double, ByVal e As Double, ByVal f As Double, ByVal g As Double, ByVal h As Double, ByVal i As Double, ByVal j As Long) As Boolean
Declare Function dcCreateBox App (ByVal xa As Double, ByVal ya  As Double, ByVal xb As Double, ByVal yb As Double) As Boolean
Declare Function dcCreateTriangle App (ByVal xa As Double, ByVal ya  As Double, ByVal xb As Double, ByVal yb  As Double, ByVal xc As Double, ByVal yc  As Double) As Boolean
Declare Function dcCreateShape App (ByRef pt() As Double, ByVal n As Long) As Boolean
Declare Function dcCreateText App (ByVal x As Double, ByVal y  As Double, ByVal w As Double, ByVal c As String) As Boolean
Declare Function dcCreateCText App (ByVal x As Double, ByVal y  As Double, ByVal r As Double, ByVal c As String) As Boolean
Declare Function dcCreateSPText App (ByRef pt() As Double, ByVal n As Long, ByVal c As String) As Boolean
Declare Function dcCreateDim App (ByVal xa As Double, ByVal ya As Double, ByVal xb As Double, ByVal yb As Double, ByVal xt As Double, ByVal yt As Double, ByVal aa As Double, ByVal ea As Double, ByVal dimtype As Long, ByVal extline As Long, ByVal c As String) As Boolean

Declare Function dcUpdateDisplay App (ByVal up As Boolean)
Declare Function dcEraseTempPoints App ()
Declare Function dcRestoreAllParms App ()
Declare Function dcSetPointParms App (ByVal c As Long, ByVal pp As Boolean)
Declare Function dcSetLineParms App (ByVal c As Long, ByVal lt As Long, ByVal lw As Long)
Declare Function dcSetCircleParms App (ByVal c As Long, ByVal lt As Long, ByVal lw As Long)
Declare Function dcSetShapesParms App (ByVal c As Long, ByVal lt As Long, ByVal lw As Long)
Declare Function dcSetTextParms App (ByVal c As Long, ByVal name As String, ByVal sytle As String, ByVal angle As Double, ByVal height As Double, ByVal flage As Long, ByVal xchar As Double, ByVal xline As Double)
Declare Function dcSetDimParms App (ByVal c As Long, ByVal name As String, ByVal sytle As String, ByVal height As Double, ByVal InOut As Boolean, ByVal AlwaysHoriz As Boolean)
Declare Function dcSetSplineParms App (ByVal c As Long, ByVal lt As Long, ByVal lw As Long)

Declare Function dcSaveAllParms App ()
Declare Function dcGetPointParms App (ByRef a As Long, ByRef b As Boolean)
Declare Function dcGetLineParms App (ByRef a As Long, ByRef b As Long, ByRef c As Long)
Declare Function dcGetCircleParms App (ByRef a As Long, ByRef b As Long, ByRef c As Long)
Declare Function dcGetShapesParms App (ByRef a As Long, ByRef b As Long, ByRef c As Long)
Declare Function dcGetTextParms App (ByRef a As Long, ByRef aa As String, ByRef bb As String, ByRef b As Double, ByRef c As Double, ByRef d As Long, ByRef e As Double, ByRef f As Double)
Declare Function dcGetDimParms App (ByRef a As Long, ByRef aa As String, ByRef bb As String, ByRef b As Double, ByRef ba As Boolean, ByRef bb As Boolean)
Declare Function dcGetSplineParms App (ByRef a As Long, ByRef b As Long, ByRef c As Long)

Declare Function dcSelectAll App ( ) As Boolean
Declare Function dcUnSelectAll App ( )
Declare Function dcSelectObjInBox App (ByVal a As Double, ByVal b As Double, ByVal c As Double, ByVal d As Double) As Boolean
Declare Function dcSetSelectBase App (ByVal a As Double, ByVal b As Double)
Declare Function dcMoveSelObjs App (ByVal a As Double, ByVal b As Double)
Declare Function dcRotateSelObjs App (ByVal a As Double)
Declare Function dcMirrorSelObjs App (ByVal a As Double, ByVal b As Double, ByVal c As Double, ByVal d As Double)
Declare Function dcScaleSelObjs App (ByVal a As Double)
Declare Function dcGroupSelObjs App (ByVal a As String)
Declare Function dcEraseSelObjs App ( )
Declare Function dcChgLayerSelObjs App (ByVal a As String)
Declare Function dcChgColorSelObjs App (ByVal a As Long)
Declare Function dcChgLineTypeSelObjs App (ByVal a As Long)
Declare Function dcChgLineWeightSelObjs App (ByVal a As Long)

Declare Function dcViewAll App ( )
Declare Function dcViewCenteredOnXY App (ByVal a As Double, ByVal b As Double)
Declare Function dcViewBox App (ByVal a As Double, ByVal b As Double, ByVal c As Double, ByVal d As Double)
Declare Function dcViewPrevious App ( )
Declare Function dcSetViewScale App (ByVal a As Double)
Declare Function dcGetViewScaleandRect App (ByRef a As Double, ByRef l As Double, ByRef b As Double, ByRef r As Double, ByRef t As Double)
Declare Function dcSetDrawingScale App (ByVal a As Double)
Declare Function dcGetDrawingScale App ( ) As Double
Declare Function dcSetDrawingUnits App (ByVal a As Long)
Declare Function dcGetDrawingUnits App ( ) As Long
Declare Function dcGetDrawingUnitsName App ( ) As String
Declare Function dcOpen App (ByVal a As String)
Declare Function dcNew App (ByVal a As String)
Declare Function dcClose App ( )
Declare Function dcCloseWithoutSaving App ( )
Declare Function dcSetDrawingWindowMode App (ByVal m As Long)
Declare Function dcOpenGroupWindow App (ByVal gname As String) As Boolean
Declare Function dcGetFirstGroupName App (ByRef gname As String) As Boolean
Declare Function dcGetNextGroupName App (ByRef gname As String) As Boolean
Declare Function dcSave App ( )
Declare Function dcSaveAs App (ByVal b As String)
Declare Function dcChangedSinceLastSave App ( ) As Boolean
Declare Function dcMarkAsSavedWithoutSaving App ( )
Declare Function dcSetActiveWindow App (ByVal a As String)
Declare Function dcGetActiveWindow App (ByRef a As String )
Declare Function dcGetDeltaCadWindowHandle App ( ) As Long
Declare Function dcGetDrawingWindowHandle App ( ) As Long
Declare Function dcGetDeltaCadVersion App (ByRef major As Long, ByRef minor As Long, ByRef month As Long, ByRef day As Long, ByRef year As Long)
Declare Function dcPrint App ( )
Declare Function dcPrintWithOutPrompt App ( )
Declare Function dcPrintPreview App ( )
Declare Function dcEndPrintPreview App ( )

Declare Function dcAddLayer App (ByVal layer As String)
Declare Function dcRenameLayer App (ByVal layer As String, ByVal oldlayer As String)
Declare Function dcDeleteLayer App (ByVal layer As String)
Declare Function dcSetCurrentLayer App (ByVal layer As String)
Declare Function dcTurnLayerOn App (ByVal layer As String)
Declare Function dcTurnLayerOff App (ByVal layer As String)
Declare Function dcIsLayerOn App (ByVal layer As String) As Boolean
Declare Function dcGetCurrentLayer App (ByRef layer As String)
Declare Function dcGetNumberofLayers App ( ) As Long
Declare Function dcGetLayerName App (ByVal n As Long, ByRef layer As String)
Declare Function dcDoesLayerExist App (ByVal layer As String) As Boolean
Declare Function dcAddPrintRegion App (ByVal s As String, ByVal a As Double, ByVal b As Double, ByVal c As Double, ByVal d As Double, ByVal e As Double, ByVal f As Long)
Declare Function dcDeletePrintRegion App (ByVal s As String)
Declare Function dcRenamePrintRegion App (ByVal s As String, ByVal ss As String)
Declare Function dcSetCurrentPrintRegion App (ByVal ss As String)
Declare Function dcGetCurrentPrintRegion App (ByRef ss As String)
Declare Function dcTurnPrintRegionLayerOn App (ByVal s As String, ByVal ss As String)
Declare Function dcTurnPrintRegionLayerOff App (ByVal s As String, ByVal ss As String)
Declare Function dcIsPrintRegionLayerOn App (ByVal s As String, ByVal ss As String) As Boolean
Declare Function dcGetNumberofPrintRegions App ( ) As Long
Declare Function dcGetPrintRegionName App (ByVal s As Long, ByRef ss As String) As Long
Declare Function dcGetPrintRegionData App (ByVal ss As String, ByRef a As Double, ByRef b As Double, ByRef c As Double, ByRef d As Double, ByRef e As Double, ByRef f As Long)

Declare Function dcGetDeltaCadProgramDirectory App (ByRef dir As String)
Declare Function dcGetNumberofDeltaCadDwgs App (ByVal dir As String) As Long
Declare Function dcGetDeltaCadDwgName App (ByVal n As Long, ByRef dir As String)
Declare Function dcGetBookmark App (ByVal n As Long, ByRef x As Double, ByRef y As Double, ByRef scale As Double)
Declare Function dcSetBookmark App (ByVal n As Long, ByVal x As Double, ByVal y As Double, ByVal scale As Double)
Declare Function dcRestoreBookmark App (ByVal n As Long)
Declare Function dcGetInitialSizeandPos App (ByRef x As Double, ByRef y As Double, ByRef scale As Double)
Declare Function dcSetInitialSizeandPos App (ByVal x As Double, ByVal y As Double, ByVal scale As Double)
Declare Function dcGetDrawingData App (ByVal x As Long, ByRef y As Double)
Declare Function dcSetDrawingData App (ByVal x As Long, ByVal y As Double)
Declare Function dcAddSymbol App (ByVal x As String, ByVal x As String, ByVal x As String)
Declare Function dcDeleteSymbol App (ByVal x As String, ByVal x As String, ByVal x As String)
Declare Function dcNewSymbolFile App (ByVal x As String, ByVal x As String, ByVal x As String)
Declare Function dcCopySymboltoClipboard App (ByVal x As String, ByVal x As String, ByVal x As String)
Declare Function dcPasteClipboardData App (ByVal x As Double, ByVal y As Double)
Declare Function dcPasteSpecialClipboardData App (ByVal x As Double, ByVal y As Double, ByVal dt As Long)
Declare Function dcCopySelObjstoClipboard App ( )

Declare Function dcGetFirstObject App (ByVal x As String) As Long
Declare Function dcGetNextObject App ( ) As Long
Declare Function dcGetFirstSelectedObject App ( ) As Long
Declare Function dcGetNextSelectedObject App ( ) As Long
Declare Function dcSelectCurrentObject App ( )
Declare Function dcUnSelectCurrentObject App ( )
Declare Function dcIsCurrentObjectSelected App ( )As Boolean
Declare Function dcEraseCurrentObject App ( )
Declare Function dcGetAreaofCurrentObject App ( ) As Double
Declare Function dcGetLengthofCurrentObject App ( ) As Double
Declare Function dcGetPointData App (ByRef x As Double, ByRef y As Double, ByRef color As Long, ByRef layer As String, ByRef perm As Boolean)
Declare Function dcGetLineData App (ByRef xa As Double, ByRef ya As Double, ByRef xb As Double, ByRef yb As Double, ByRef color As Long, ByRef lt As Long, ByRef lw As Long, ByRef layer As String, ByRef arrow As Long)
Declare Function dcGetSplineData App (ByRef vert As Double, ByRef num As Long, ByRef color As Long, ByRef lt As Long, ByRef lw As Long, ByRef layer As String, ByRef open As Boolean)
Declare Function dcGetCircleData App (ByRef cx As Double, ByRef cy As Double, ByRef xa As Double, ByRef ya As Double, ByRef xb As Double, ByRef yb As Double, _ 
ByRef hrad As Double, ByRef wrad As Double, ByRef angle As Double,  ByRef arrow As Long, ByRef color As Long, ByRef lt As Long, ByRef lw As Long, ByRef layer As String)
Declare Function dcGetShapeData App (ByRef vert As Double, ByRef num As Long, ByRef color As Long, ByRef lt As Long, ByRef lw As Long, ByRef layer As String)
Declare Function dcGetTextData App (ByRef x As Double, ByRef y As Double, ByRef c As String, ByRef xchar As Double, ByRef xline As Double, ByRef angle As Double, ByRef height As Double, _ 
ByRef width As Double, ByRef font As String, ByRef style As String, ByRef flags As Long, ByRef color As Long, ByRef layer As String)
Declare Function dcGetCTextData App (ByRef x As Double, ByRef y As Double, ByRef c As String, ByRef xchar As Double, ByRef angle As Double, ByRef height As Double, _ 
ByRef rad As Double, ByRef font As String, ByRef style As String, ByRef flags As Long, ByRef color As Long, ByRef layer As String)
Declare Function dcGetSPTextData App (ByRef vert As Double, ByRef num As Long, ByRef c As String, ByRef xchar As Double, ByRef height As Double, _ 
ByRef font As String, ByRef style As String, ByRef flags As Long, ByRef color As Long, ByRef layer As String)
Declare Function dcGetDimData App (ByRef xa As Double, ByRef ya As Double, ByRef xb As Double, ByRef yb As Double, ByRef xt As Double, ByRef yt As Double, ByRef c As String, ByRef dimtype As Long, ByRef extline As Long, _ 
ByRef dimangle As Double, ByRef extangle As Double, ByRef height As Double, ByRef font As String, ByRef style As String, ByRef color As Long, ByRef layer As String)
Declare Function dcGetGroupData App (ByRef x As Double, ByRef y As Double, ByRef name As String, ByRef scale As Double, ByRef angle As Double, ByRef mirror_horz As Boolean, ByRef layer As String)
Declare Function dcGetPictureData App (ByRef type As Long, ByRef x As Double, ByRef y As Double, ByRef w As Double, ByRef h As Double, ByRef orig_w As Double, ByRef orig_h As Double, ByRef layer As String, ByRef angle As Double, ByRef mirror As Boolean)
Declare Function dcGetObjectBox App (ByRef left As Double, ByRef bottom As Double, ByRef right As Double, ByRef top As Double)
Declare Function dcGetObjectLayer App (ByRef layer As String)
Declare Function dcCopyCurrentPicturetoFile App (ByVal s As String)
Declare Function dcSetSelCopyMode App (ByVal b As Boolean)
Declare Function dcGetSelCopyMode App ( ) As Boolean
Declare Function dcIsSelected App ( ) As Boolean
Declare Function dcGetObjectAt App (ByVal x As Double, ByVal y As Double, ByVal n As Double) As Long
Declare Function dcExportScreentoBMPFile App (ByVal s As String, ByVal dpi As Long)
Declare Function dcExportScreentoJPGFile App (ByVal s As String, ByVal dpi As Long)
Declare Function dcCopyBMPFiletoClipboard App (ByVal s As String)
Declare Function dcCopyJPGFiletoClipboard App (ByVal s As String)
Declare Function dcUnGroupAllGroups App ( )
Declare Function dcUnGroupCurrentObject App ( )
Declare Function dcReadInput App (ByVal s As String) As Double
Declare Function dcGetExtentRect App (ByRef type As Double,ByRef type As Double,ByRef type As Double,ByRef type As Double)
Declare Function dcClearUndo App ( )
Declare Function dcExecuteCommand App (ByVal a As String, ByVal b As Boolean)
