'----------------------------------------------------------------------
Sub Main()

Dim a(102) As Double
Dim b(102) As Double

If(dcSelectAll) Then dcEraseSelObjs

dcSetDrawingScale 1.0

dcSetLineParms dcBLACK, dcSOLID, dcTHIN
dcSetSplineParms dcRED, dcSOLID, dcTHIN
dcSetTextParms dcRED, "Times New Roman", "Bold", 0, 16, 4, 0, 0 

p = 1.0 ' x Focus location

a(1) = 0
a(2) = 0
For n=1 To 50
  x = n / 50
  y = Sqrt(4 * p * x)

  a(n*2+1) = x
  a(n*2+2) = y
  b(n*2+1) = x
  b(n*2+2) = -y

  If n = 4 Or n = 20 Or n = 40 Then
    dcCreateLine p,0,x,y
    dcCreateLine x,y,p*4,y
  End If

Next j

dcCreateSpline a(1), 51, False
dcCreateSpline b(1), 51, False

dcCreateText p+0.1, 0, 0, "Focus"

dcViewAll

End Sub
'----------------------------------------------------------------------
Function Sqrt(ByVal n As Double) As Double
Sqrt = Exp(Log(n)/2)
End Function
'----------------------------------------------------------------------
