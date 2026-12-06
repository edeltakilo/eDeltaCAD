Sub Main()

Begin Dialog GetYearDialog 16,16, 132, 47, "Calendar"
  Text 4,4,61,8, "Enter the year"
  TextBox 4,16,49,12, .IDD_Year
  OKButton 72,4,37,12
  CancelButton 72,20,37,12
End Dialog


Dim dlg As GetYearDialog
Dim y As Long

If(dcSelectAll) Then dcEraseSelObjs

dcSetDrawingScale 1.0

dlg.IDD_Year = Year(Now)
Button = Dialog(dlg)
y = dlg.IDD_Year

If Button = -1 Then
  Draw_Calendar y, 0, 0
  dcViewAll
End If

End Sub

'****************************************************************************

Sub Draw_Calendar(ByVal yr As Long, ByVal xx As Double, ByVal yy As Double)

Dim ms_x As Double
Dim ms_y As Double
Dim y_text_h As Double
Dim M_num_days(12) As Long
Dim j As Long
Dim k As Long
Dim x As Double
Dim y As Double
Dim so As Long
Dim M As Long
Dim y_text As String

ms_x = 3
ms_y = 1.75
y_text_h = 36
M_num_days(1)  = 31
M_num_days(2)  = 28
M_num_days(3)  = 31
M_num_days(4)  = 30
M_num_days(5)  = 31
M_num_days(6)  = 30
M_num_days(7)  = 31
M_num_days(8)  = 31
M_num_days(9)  = 30
M_num_days(10) = 31
M_num_days(11) = 30
M_num_days(12) = 31

M = 1
x = xx
y = yy

' Calc the following from the Year number
so = Get_Day_Year_Starts_on (yr)
If so >= 7 Then
  so  = so - 7
  M_num_days(2) = M_num_days(2) + 1 ' leap Year
End If

dcSetTextParms 0, "Times New Roman", "Bold", 0, y_text_h, 21, 0, 0
y_text = Str(yr)

dcCreateText x, y, 0, y_text

y = y - ms_y /3

For k = 1 To 4
  x = xx - ms_x
  For j = 1 To 3
    so = Draw_Month(x, y, yr, M, so, M_num_days(M))
    M = M + 1
    x = x + ms_x
  Next j
  y = y - ms_y
Next k

End Sub

'****************************************************************************

Function Draw_Month(ByVal xx As Double, ByVal yy As Double, ByVal yr As Long, ByVal M As Long, ByVal start_on As Long, ByVal num_days As Long) As Long

Dim ds_x As Double
Dim ds_y As Double
Dim d_text_h As Double
Dim M_text(12) As String
Dim j As Long
Dim k As Long
Dim x As Double
Dim y As Double
Dim d As Long
Dim jj As Long
Dim d_text As String

ds_x = .4 ' Day spacing
ds_y = .2 ' Day spacing
d_text_h = 12
jj = 0

M_text(1) = "January"
M_text(2) = "February"
M_text(3) = "March"
M_text(4) = "April"
M_text(5) = "May"
M_text(6) = "June"
M_text(7) = "July"
M_text(8) = "August"
M_text(9) = "September"
M_text(10) = "October"
M_text(11) = "November"
M_text(12) = "December"

d = 1 - start_on
y = yy
x = xx

dcSetTextParms 0, "Arial", "Bold", 0, d_text_h*1.5, 21, 0, 0

dcCreateText x, y, 0, M_text(M)
y = y - ds_y*3/2

dcSetTextParms 0, "Arial", "Regular", 0, d_text_h, 21, 0, 0

For k=1 To 6
  x = xx - ds_x*3
  For j = 1 To 7
    If d > num_days Then
      jj = j - 1
      Exit For
    End If

    If d > 0 Then
	d_text = Format(d)
      dcCreateText x, y, 0, d_text
    End If

    x = x + ds_x

    If yr = 1582 And M = 10 And d = 4 Then d = d + 10
    d = d + 1
  Next j
  If d > num_days Then Exit For
  y = y - ds_y
Next k

Draw_Month = jj

End Function

'****************************************************************************

Function Get_Day_Year_Starts_on(ByVal Yr As Long) As Long

Dim so As Long

Dim f As Long
Dim s As Long

If Yr < 0 Then
  so = ((((Yr + Int((Yr+3)/4) + 4) Mod 7) + 7) Mod 7)
  If(Yr Mod 4)=0 Then so = so + 7 ' Leap Year
ElseIf Yr < 1582 Then
  so = (Yr + Int((Yr+3)/4) + 4) Mod 7
  If (Yr Mod 4)=0 Then so = so + 7 '// Leap Year
ElseIf Yr = 1582 Then
  so = 1
Else
 so = (Yr + Int((Yr+3)/4) - Int((Yr+99)/100) + Int((Yr+399)/400) + 6) Mod 7
  If ((Yr Mod 4)=0)And(((Yr Mod 400)=0)Or((Yr Mod 100) <> 0)) Then so  = so + 7 ' Leap Year
End If

Get_Day_Year_Starts_on = so

End Function

'****************************************************************************
