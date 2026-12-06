Sub Main

Begin Dialog GETBCDIALOG 29,39, 166, 100, "UPC Barcode"
  Text 4,4,113,8, "Manufacturer Number (6 digit)"
  TextBox 4,12,49,12, .IDD_Manufacturer
  Text 4,28,97,8, "Item number (5 digit)"
  TextBox 4,36,49,12, .IDD_Item
  Text 4,52,153,8, "Reduce height from standard (0.85"
  TextBox 4,60,49,12, .IDD_Reduce
  Text 4,76,133,8, "Decrease bar width (0.010"
  TextBox 4,84,49,12, .IDD_Decrease
  OKButton 120,4,37,12
End Dialog

Dim j As Long
Dim t As Double
Dim b As Double
Dim l As Double
Dim r As Double
Dim ll As Double
Dim pat(10,3) As Long
Dim nn(12) As Long
Dim cc As Long
Dim dlg As GetBCDialog
Dim barreductionwidth As Double
Dim reduce As Double

dlg.IDD_Manufacturer = "000000"
dlg.IDD_Item = "00000"
dlg.IDD_Reduce = 0.0
dlg.IDD_Decrease = 0.000
Button = Dialog(dlg)

If Button = -1 Then
j = dlg.IDD_Manufacturer
nn(6)  = j Mod 10 : j = (j - nn(6)) / 10
nn(5)  = j Mod 10 : j = (j - nn(5)) / 10
nn(4)  = j Mod 10 : j = (j - nn(4)) / 10
nn(3)  = j Mod 10 : j = (j - nn(3)) / 10
nn(2)  = j Mod 10 : j = (j - nn(2)) / 10
nn(1)  = j Mod 10 : j = (j - nn(1)) / 100
If j > 0 Then MsgBox "Manufacturer number too large"

j = dlg.IDD_Item
nn(11) = j Mod 10 : j = (j - nn(11)) / 10
nn(10) = j Mod 10 : j = (j - nn(10)) / 10
nn(9)  = j Mod 10 : j = (j - nn(9)) / 10
nn(8)  = j Mod 10 : j = (j - nn(8)) / 10
nn(7)  = j Mod 10 : j = (j - nn(7)) / 100
If j > 0 Then MsgBox "Item number too large"

barreductionwidth = dlg.IDD_Decrease
If barreductionwidth < 0.0 Then barreductionwidth = -barreductionwidth
If barreductionwidth > 0.01 Then barreductionwidth = 0.01

reduce = dlg.IDD_Reduce
If reduce < 0.0 Then reduce = -reduce
If reduce > 0.85 Then reduce = 0.85

dcUpdateDisplay False
dcSelectAll
If dcIsSelected Then dcEraseSelObjs
dcSetShapesParms dcBLACK, dcFILL, dcTHIN

pat(1,1)  = 3 : pat(1,2)  = 2 : pat(1,3)  = 1
pat(2,1)  = 2 : pat(2,2)  = 2 : pat(2,3)  = 2
pat(3,1)  = 2 : pat(3,2)  = 1 : pat(3,3)  = 2
pat(4,1)  = 1 : pat(4,2)  = 4 : pat(4,3)  = 1
pat(5,1)  = 1 : pat(5,2)  = 1 : pat(5,3)  = 3
pat(6,1)  = 1 : pat(6,2)  = 2 : pat(6,3)  = 3
pat(7,1)  = 1 : pat(7,2)  = 1 : pat(7,3)  = 1
pat(8,1)  = 1 : pat(8,2)  = 3 : pat(8,3)  = 1
pat(9,1)  = 1 : pat(9,2)  = 2 : pat(9,3)  = 1
pat(10,1) = 3 : pat(10,2) = 1 : pat(10,3) = 1

cc = 10 - ((nn(1) + nn(3) + nn(5) + nn(7) + nn(9) + nn(11)) * 3 + _ 
           nn(2) + nn(4) + nn(6) + nn(8) + nn(10)) Mod 10
If cc = 10 Then cc = 0
nn(12) = cc

t = 0.51 - reduce
b = -0.455
l = -0.6175   : r = l + 0.013 : CreateBar l, b, r, t, barreductionwidth
l = l + 0.026 : r = l + 0.013 : CreateBar l, b, r, t, barreductionwidth
l = -0.0195   : r = l + 0.013 : CreateBar l, b, r, t, barreductionwidth
l = l + 0.026 : r = l + 0.013 : CreateBar l, b, r, t, barreductionwidth
l = 0.5785    : r = l + 0.013 : CreateBar l, b, r, t, barreductionwidth
l = l + 0.026 : r = l + 0.013 : CreateBar l, b, r, t, barreductionwidth

l = -0.5785 : t = 0.51 - reduce : b = -0.455 ' Left bars
For j = 1 To 6
  If j = 2 Then b = -0.39
  n = nn(j) + 1
  ll = l + pat(n,1) * 0.013
  r  = ll+ pat(n,2) * 0.013
  CreateBar ll, b, r, t, barreductionwidth
  dcCreateBox ll, b, r, t
  ll = r + pat(n,3) * 0.013
  r = l + 0.091
  CreateBar ll, b, r, t, barreductionwidth
  l = r
Next j

l = 0.0325 : t = 0.51 - reduce : b = -0.39 ' Right bars
For j = 1 To 6
  If j = 6 Then b = -0.455
  n = nn(j+6) + 1
  r  = l + pat(n,1) * 0.013
  CreateBar l, b, r, t, barreductionwidth
  ll = r + pat(n,2) * 0.013
  r  = ll+ pat(n,3) * 0.013
  CreateBar ll, b, r, t, barreductionwidth
  l = l + 0.091
Next j

' text
y = -0.51

dcSetTextParms dcBLACK, "Arial", "Regular", 0, 8, 8, 0, 0
dcCreateText -0.7361, y, 0, Format(nn(1))
dcSetTextParms dcBLACK, "Arial", "Regular", 0, 10, 8, 0, 0
dcCreateText -0.4615, y, 0, Format(nn(2))
dcCreateText -0.3861, y, 0, Format(nn(3))
dcCreateText -0.2947, y, 0, Format(nn(4))
dcCreateText -0.2056, y, 0, Format(nn(5))
dcCreateText -0.1131, y, 0, Format(nn(6))
dcCreateText  0.0430, y, 0, Format(nn(7))
dcCreateText  0.1347, y, 0, Format(nn(8))
dcCreateText  0.2251, y, 0, Format(nn(9))
dcCreateText  0.3165, y, 0, Format(nn(10))
dcCreateText  0.4075, y, 0, Format(nn(11))
dcSetTextParms dcBLACK, "Arial", "Regular", 0, 8, 8, 0, 0
dcCreateText  0.6926, y, 0, Format(nn(12))

dcViewAll
dcUpdateDisplay True
End If
End Sub

Sub CreateBar(ByVal l As Double, ByVal b As Double, ByVal r As Double, _ 
              ByVal t As Double, ByVal red)
dcCreateBox l+red/2.0, b, r-red/2.0, t

End Sub
